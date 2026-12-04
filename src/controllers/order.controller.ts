import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';

function orderError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

/** GET /api/order — List and filter orders */
export async function getOrders(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const { status, startDate, endDate, customer } = req.query;

    const where: any = {};
    if (req.user?.role !== 'admin') {
      where.customer = { email: req.user?.sub };
    }

    if (status && ['pending', 'delivered', 'returned'].includes(status as string)) {
      where.status = status;
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = new Date(startDate as string);
      if (endDate) where.createdAt.lte = new Date(`${endDate}T23:59:59.999Z`);
    }

    if (customer && req.user?.role === 'admin') {
      const term = customer as string;
      where.customer = {
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } },
        ],
      };
    }

    const orders = await prisma.order.findMany({
      where,
      include: {
        items: true,
        customer: true,
        statusHistory: { orderBy: { timestamp: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const productIds = [...new Set(orders.flatMap((order) =>
      order.items.map((item) => Number(item.productId)).filter(Number.isSafeInteger)
    ))];
    const products = productIds.length
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: {
            id: true,
            name: true,
            price: true,
            category: true,
            platform: true,
            deliveryMethod: true,
            pictures: true,
            stock: true,
            inStock: true,
          },
        })
      : [];
    const productsById = new Map(products.map((product) => [product.id, product]));
    const ordersWithInventory = orders.map((order) => ({
      ...order,
      items: order.items.map((item) => ({
        ...item,
        product: productsById.get(Number(item.productId)) ?? null,
      })),
    }));

    res.status(200).json({
      success: true,
      count: orders.length,
      orders: ordersWithInventory,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch orders.',
    });
  }
}

/** POST /api/order — Create order */
export async function createOrder(req: Request, res: Response): Promise<void> {
  const body = req.body;
  const orderData = body.order || body;
  const idempotencyKey = req.get('Idempotency-Key') || orderData.idempotencyKey;

  try {
    const { items, total, customer } = orderData;

    if (!items || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({
        success: false,
        message: 'Order must contain at least one item.',
      });
      return;
    }

    if (typeof total !== 'number' || total < 0) {
      res.status(400).json({
        success: false,
        message: 'Total amount must be a non-negative number.',
      });
      return;
    }

    if (!customer || typeof customer !== 'object') {
      res.status(400).json({
        success: false,
        message: 'Customer information is required.',
      });
      return;
    }

    for (const item of items) {
      if (!item.productId) {
        res.status(400).json({
          success: false,
          message: 'Each item must specify a valid productId.',
        });
        return;
      }
      if (!Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1) {
        res.status(400).json({
          success: false,
          message: 'Each item quantity must be a positive integer.',
        });
        return;
      }
      const productId = Number(String(item.productId).trim());
      if (!Number.isSafeInteger(productId) || productId <= 0) {
        res.status(400).json({
          success: false,
          message: 'Each item must specify a valid numeric productId.',
        });
        return;
      }
    }

    if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !idempotencyKey.trim())) {
      res.status(400).json({ success: false, message: 'Idempotency key must be a non-empty string.' });
      return;
    }

    const normalizedItems = items.map((item: any) => ({
      productId: Number(String(item.productId).trim()),
      quantity: Number(item.quantity),
    }));

    const result = await prisma.$transaction(async (transaction) => {
      if (idempotencyKey) {
        const existingOrder = await transaction.order.findUnique({
          where: { idempotencyKey },
          include: { items: true, customer: true, statusHistory: true },
        });
        if (existingOrder) return { order: existingOrder, replayed: true };
      }

      for (const item of normalizedItems) {
        const product = await transaction.product.findUnique({
          where: { id: item.productId },
          select: { id: true, stock: true },
        });
        if (!product) {
          throw orderError(`Product ${item.productId} was not found.`, 404);
        }
        if (product.stock < item.quantity) {
          throw orderError(`Insufficient stock for product ${item.productId}.`, 409);
        }

        const updatedCount = await transaction.$executeRaw`
          UPDATE "Product"
          SET "stock" = "stock" - ${item.quantity},
              "sold" = "sold" + ${item.quantity},
              "inStock" = ("stock" - ${item.quantity}) > 0,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "id" = ${item.productId} AND "stock" >= ${item.quantity}
        `;
        if (updatedCount !== 1) {
          throw orderError(`Insufficient stock for product ${item.productId}.`, 409);
        }
      }

      const customerEmail = typeof customer.email === 'string' ? customer.email.trim().toLowerCase() : '';
      const existingCustomer = customerEmail
        ? await transaction.customer.findFirst({ where: { email: customerEmail }, orderBy: { id: 'asc' } })
        : null;
      const orderCustomer = existingCustomer
        ? {
            connect: { id: existingCustomer.id },
          }
        : {
            create: {
              name: customer.name || 'Guest Client',
              email: customerEmail || null,
              address: customer.address || null,
              city: customer.city || null,
              phone: customer.phone || null,
            },
          };

      const order = await transaction.order.create({
        data: {
          total,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          status: 'pending',
          customer: orderCustomer,
          items: {
            create: normalizedItems.map((item: { productId: number; quantity: number }) => ({
              productId: String(item.productId),
              quantity: item.quantity,
            })),
          },
          statusHistory: {
            create: [{ status: 'pending', note: 'Order registered via checkout' }],
          },
        },
        include: {
          items: true,
          customer: true,
          statusHistory: true,
        },
      });

      return { order, replayed: false };
    });

    res.status(result.replayed ? 200 : 201).json({
      success: true,
      message: result.replayed ? 'Order already processed.' : 'Order created successfully.',
      order: result.order,
    });
  } catch (error: any) {
    console.error('[createOrder]', error);
    if (error.code === 'P2002' && idempotencyKey) {
      const existingOrder = await prisma.order.findUnique({
        where: { idempotencyKey },
        include: { items: true, customer: true, statusHistory: true },
      });
      if (existingOrder) {
        res.status(200).json({
          success: true,
          message: 'Order already processed.',
          order: existingOrder,
        });
        return;
      }
    }
    res.status(error.status || 500).json({
      success: false,
      message: error.message || 'Failed to create order record.',
    });
  }
}

/** GET /api/order/analytics */
export async function getOrderAnalytics(_req: Request, res: Response): Promise<void> {
  try {
    const now = new Date();
    const oneWeekAgo = new Date(now);
    oneWeekAgo.setDate(now.getDate() - 7);
    const oneMonthAgo = new Date(now);
    oneMonthAgo.setMonth(now.getMonth() - 1);

    const [totalOrders, pendingOrders, deliveredOrders, returnedOrders, weeklyRaw, monthlyRaw] =
      await Promise.all([
        prisma.order.count(),
        prisma.order.count({ where: { status: 'pending' } }),
        prisma.order.count({ where: { status: 'delivered' } }),
        prisma.order.count({ where: { status: 'returned' } }),

        // Group by day over last 7 days
        prisma.$queryRaw<{ date: string; orders: bigint; revenue: number }[]>`
          SELECT
            TO_CHAR("createdAt", 'YYYY-MM-DD') AS date,
            COUNT(*)::bigint AS orders,
            COALESCE(SUM(total), 0) AS revenue
          FROM "Order"
          WHERE "createdAt" >= ${oneWeekAgo}
          GROUP BY date
          ORDER BY date ASC
        `,

        // Group by month over last 30 days
        prisma.$queryRaw<{ month: string; orders: bigint; revenue: number }[]>`
          SELECT
            TO_CHAR("createdAt", 'YYYY-MM') AS month,
            COUNT(*)::bigint AS orders,
            COALESCE(SUM(total), 0) AS revenue
          FROM "Order"
          WHERE "createdAt" >= ${oneMonthAgo}
          GROUP BY month
          ORDER BY month ASC
        `,
      ]);

    res.status(200).json({
      success: true,
      statistics: {
        totalOrders,
        pendingOrders,
        deliveredOrders,
        returnedOrders,
        weeklyData: weeklyRaw.map((r) => ({
          date: r.date,
          orders: Number(r.orders),
          revenue: Number(r.revenue),
        })),
        monthlyData: monthlyRaw.map((r) => ({
          month: r.month,
          orders: Number(r.orders),
          revenue: Number(r.revenue),
        })),
      },
    });
  } catch (error: any) {
    console.error('[getOrderAnalytics]', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to calculate analytics.',
    });
  }
}

/** GET /api/order/date-range?start=...&end=... */
export async function getOrdersByDateRange(req: Request, res: Response): Promise<void> {
  try {
    const { start, end } = req.query;

    if (!start || !end) {
      res.status(400).json({
        success: false,
        message: 'Both "start" and "end" date query parameters are required.',
      });
      return;
    }

    const startDate = new Date(start as string);
    const endDate = new Date(end as string);
    endDate.setHours(23, 59, 59, 999);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      res.status(400).json({
        success: false,
        message: 'Invalid ISO date format. Use YYYY-MM-DD.',
      });
      return;
    }

    const orders = await prisma.order.findMany({
      where: {
        createdAt: { gte: startDate, lte: endDate },
      },
      include: { items: true, customer: true, statusHistory: true },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** GET /api/order/customer/:email */
export async function getOrdersByCustomerEmail(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const email = decodeURIComponent(req.params.email);
    if (req.user?.role !== 'admin' && email.toLowerCase() !== req.user?.sub.toLowerCase()) {
      res.status(403).json({ success: false, message: 'You may only view your own orders.' });
      return;
    }

    const orders = await prisma.order.findMany({
      where: { customer: { email } },
      include: { items: true, customer: true, statusHistory: true },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** GET /api/order/:id */
export async function getOrderById(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ success: false, message: 'Invalid order ID.' });
      return;
    }

    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true, customer: true, statusHistory: true },
    });

    if (!order) {
      res.status(404).json({ success: false, message: 'Order record not found.' });
      return;
    }
    if (req.user?.role !== 'admin' && order.customer.email?.toLowerCase() !== req.user?.sub.toLowerCase()) {
      res.status(403).json({ success: false, message: 'You may only view your own orders.' });
      return;
    }

    res.status(200).json({ success: true, order });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** PUT /api/order/status/:id */
export async function updateOrderStatus(req: Request, res: Response): Promise<void> {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ success: false, message: 'Invalid order ID.' });
      return;
    }

    const { status, note } = req.body;

    if (!status || !['pending', 'delivered', 'returned'].includes(status)) {
      res.status(400).json({
        success: false,
        message: 'Invalid status. Must be "pending", "delivered", or "returned".',
      });
      return;
    }

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Order record not found.' });
      return;
    }

    const dateUpdates: any = {};
    if (status === 'delivered') dateUpdates.deliveryDate = new Date();
    if (status === 'returned') dateUpdates.returnDate = new Date();

    const updatedOrder = await prisma.order.update({
      where: { id },
      data: {
        status,
        ...dateUpdates,
        statusHistory: {
          create: [{ status, note: note || `Order transitioned to ${status}` }],
        },
      },
      include: { items: true, customer: true, statusHistory: true },
    });

    res.status(200).json({
      success: true,
      message: `Order status updated to ${status}.`,
      order: updatedOrder,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}
