import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';

async function findCustomer(req: AuthenticatedRequest) {
  if (!req.user?.sub) return null;
  const account = await prisma.account.findUnique({
    where: { email: req.user.sub },
    select: { customer: true },
  });
  return account?.customer ?? null;
}

export async function getCart(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const customer = await findCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'Customer account not found.' });
      return;
    }

    const cartItems = await prisma.cartItem.findMany({
      where: { customerId: customer.id },
      include: { product: true },
      orderBy: { createdAt: 'asc' },
    });
    res.status(200).json({
      success: true,
      items: cartItems.map(({ product, quantity }) => ({ ...product, quantity })),
    });
  } catch (error) {
    console.error('[account.getCart]', error);
    res.status(500).json({ success: false, message: 'Could not load the saved cart.' });
  }
}

export async function replaceCart(req: AuthenticatedRequest, res: Response): Promise<void> {
  const rawItems = req.body.items;
  if (!Array.isArray(rawItems) || rawItems.length > 100) {
    res.status(400).json({ success: false, message: 'Cart items must be an array of at most 100 products.' });
    return;
  }

  const quantities = new Map<number, number>();
  for (const item of rawItems) {
    const productId = Number(item?.productId ?? item?.id ?? item?._id ?? item?.specid);
    const quantity = Number(item?.quantity);
    if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
      res.status(400).json({ success: false, message: 'Each cart item needs a valid product and positive quantity.' });
      return;
    }
    quantities.set(productId, (quantities.get(productId) || 0) + quantity);
  }

  try {
    const customer = await findCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'Customer account not found.' });
      return;
    }

    await prisma.$transaction(async (transaction) => {
      const products = quantities.size
        ? await transaction.product.findMany({ where: { id: { in: [...quantities.keys()] } } })
        : [];
      const productsById = new Map(products.map((product) => [product.id, product]));
      for (const [productId, quantity] of quantities) {
        const product = productsById.get(productId);
        if (!product) throw Object.assign(new Error(`Product ${productId} no longer exists.`), { status: 404 });
        if (!product.inStock || product.stock < quantity) {
          throw Object.assign(new Error(`${product.name} has only ${product.stock} remaining.`), { status: 409 });
        }
      }

      await transaction.cartItem.deleteMany({ where: { customerId: customer.id } });
      if (quantities.size) {
        await transaction.cartItem.createMany({
          data: [...quantities].map(([productId, quantity]) => ({
            customerId: customer.id,
            productId,
            quantity,
          })),
        });
      }
    });

    await getCart(req, res);
  } catch (error: any) {
    if (error.status) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    console.error('[account.replaceCart]', error);
    res.status(500).json({ success: false, message: 'Could not save the cart.' });
  }
}

export async function getFavorites(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const customer = await findCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'Customer account not found.' });
      return;
    }

    const favorites = await prisma.favorite.findMany({
      where: { customerId: customer.id },
      include: { product: true },
      orderBy: { createdAt: 'asc' },
    });
    res.status(200).json({
      success: true,
      products: favorites.map(({ product }) => product),
    });
  } catch (error) {
    console.error('[account.getFavorites]', error);
    res.status(500).json({ success: false, message: 'Could not load saved favorites.' });
  }
}

export async function replaceFavorites(req: AuthenticatedRequest, res: Response): Promise<void> {
  const rawIds = req.body.productIds;
  if (!Array.isArray(rawIds) || rawIds.length > 500) {
    res.status(400).json({ success: false, message: 'Favorite product IDs must be an array of at most 500 entries.' });
    return;
  }
  const productIds = [...new Set(rawIds.map(Number))];
  if (productIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    res.status(400).json({ success: false, message: 'Favorite product IDs must be positive integers.' });
    return;
  }

  try {
    const customer = await findCustomer(req);
    if (!customer) {
      res.status(401).json({ success: false, message: 'Customer account not found.' });
      return;
    }
    const existingProducts = productIds.length
      ? await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true } })
      : [];
    if (existingProducts.length !== productIds.length) {
      res.status(404).json({ success: false, message: 'One or more favorite products no longer exist.' });
      return;
    }

    await prisma.$transaction(async (transaction) => {
      await transaction.favorite.deleteMany({ where: { customerId: customer.id } });
      if (productIds.length) {
        await transaction.favorite.createMany({
          data: productIds.map((productId) => ({ customerId: customer.id, productId })),
        });
      }
    });
    res.status(200).json({ success: true, productIds });
  } catch (error) {
    console.error('[account.replaceFavorites]', error);
    res.status(500).json({ success: false, message: 'Could not save favorites.' });
  }
}
