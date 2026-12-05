import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import fs from 'fs/promises';
import path from 'path';
import { UPLOAD_DIR } from '../middleware/upload';
import { Prisma } from '@prisma/client';

const categories = ['Streaming', 'Gaming', 'Software', 'Other'];
const productTypes = ['account', 'subscription', 'license', 'gift-card'];
const durations = ['1-month', '3-months', '6-months', '1-year', 'lifetime', 'N/A'];
const deliveryMethods = ['email', 'instant', 'manual'];

function uploadedFiles(req: Request): Express.Multer.File[] {
  return Array.isArray(req.files) ? req.files : [];
}

async function removeUploadedFiles(files: Express.Multer.File[]): Promise<void> {
  await Promise.all(files.map((file) => fs.unlink(file.path).catch((error) => {
    console.error(`[product.upload.cleanup] Failed to remove ${file.path}:`, error);
  })));
}

/** GET /api/products */
export async function getProducts(_req: Request, res: Response): Promise<void> {
  try {
    const products = await prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch products.',
    });
  }
}

/** GET /api/products/all — External public endpoint with x-api-key */
export async function getPublicProducts(_req: Request, res: Response): Promise<void> {
  try {
    const products = await prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      products,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch products.',
    });
  }
}

/** GET /api/products/:id */
export async function getProductById(req: Request, res: Response): Promise<void> {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ success: false, message: 'Invalid product ID.' });
      return;
    }

    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) {
      res.status(404).json({ success: false, message: 'Product record not found.' });
      return;
    }

    res.status(200).json({ success: true, product });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** POST /api/products & POST /api/products/upload — Multipart upload */
export async function createProduct(req: Request, res: Response): Promise<void> {
  try {
    const {
      name,
      price,
      desc,
      fullDesc,
      category,
      productType,
      platform,
      subscriptionDuration = 'N/A',
      deliveryMethod = 'email',
      inStock,
    } = req.body;

    const files = uploadedFiles(req);
    const numericPrice = Number(price);
    const stockQuantity = req.body.stock === undefined ? 20 : Number(req.body.stock);

    if (!name?.trim() || !Number.isFinite(numericPrice) || numericPrice <= 0 ||
      !desc?.trim() || !fullDesc?.trim() || !category || !productType || !platform?.trim()) {
      res.status(400).json({
        success: false,
        message: 'Provide a name, positive price, descriptions, category, product type, and platform.',
      });
      return;
    }

    if (!Number.isSafeInteger(stockQuantity) || stockQuantity < 0) {
      res.status(400).json({ success: false, message: 'Stock must be a non-negative whole number.' });
      return;
    }

    if (!files || files.length === 0) {
      res.status(400).json({
        success: false,
        message: 'At least one visual asset image file is required.',
      });
      return;
    }

    if (!categories.includes(category)) {
      res.status(400).json({ success: false, message: 'Invalid category classification.' });
      return;
    }

    if (!productTypes.includes(productType)) {
      res.status(400).json({ success: false, message: 'Invalid product type specification.' });
      return;
    }

    // Map uploaded files to public URLs
    const pictureUrls = files.map((file) => `/uploads/${file.filename}`);
    const isAvailable = inStock === 'on' || inStock === 'true' || inStock === true;

    if (!durations.includes(subscriptionDuration) || !deliveryMethods.includes(deliveryMethod)) {
      res.status(400).json({ success: false, message: 'Invalid subscription duration or delivery method.' });
      await removeUploadedFiles(files);
      return;
    }

    let product;
    try {
      product = await prisma.product.create({
        data: {
          name: name.trim(),
          price: numericPrice,
          desc: desc.trim(),
          fullDesc: fullDesc.trim(),
          category,
          productType,
          platform: platform.trim(),
          subscriptionDuration,
          deliveryMethod,
          stock: stockQuantity,
          inStock: stockQuantity > 0 && isAvailable,
          pictures: pictureUrls,
          views: 0,
          stars: 0,
          sold: 0,
        },
      });
    } catch (error) {
      await removeUploadedFiles(files);
      throw error;
    }

    res.status(201).json({
      success: true,
      message: 'Product registered successfully in database.',
      product,
    });
  } catch (error: any) {
    console.error('[createProduct]', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to create product record.',
    });
  }
}

/** PUT /api/products/:id */
export async function updateProduct(req: Request, res: Response): Promise<void> {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ success: false, message: 'Invalid product ID.' });
      return;
    }

    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Product record not found.' });
      return;
    }

    const body = req.body;
    const files = uploadedFiles(req);
    const data: Prisma.ProductUncheckedUpdateInput = {};

    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        res.status(400).json({ success: false, message: 'Product name is required.' });
        await removeUploadedFiles(files);
        return;
      }
      data.name = body.name.trim();
    }
    if (body.price !== undefined) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price <= 0) {
        res.status(400).json({ success: false, message: 'Price must be a positive number.' });
        await removeUploadedFiles(files);
        return;
      }
      data.price = price;
    }
    if (body.stock !== undefined) {
      const stock = Number(body.stock);
      if (!Number.isSafeInteger(stock) || stock < 0) {
        res.status(400).json({ success: false, message: 'Stock must be a non-negative whole number.' });
        await removeUploadedFiles(files);
        return;
      }
      data.stock = stock;
      data.inStock = stock > 0;
    }

    for (const [field, value] of [
      ['desc', body.desc],
      ['fullDesc', body.fullDesc],
      ['platform', body.platform],
    ] as const) {
      if (value !== undefined) {
        if (typeof value !== 'string' || !value.trim()) {
          res.status(400).json({ success: false, message: `${field} cannot be empty.` });
          await removeUploadedFiles(files);
          return;
        }
        data[field] = value.trim();
      }
    }
    if (body.category !== undefined) {
      if (!categories.includes(body.category)) {
        res.status(400).json({ success: false, message: 'Invalid category classification.' });
        await removeUploadedFiles(files);
        return;
      }
      data.category = body.category;
    }
    if (body.productType !== undefined) {
      if (!productTypes.includes(body.productType)) {
        res.status(400).json({ success: false, message: 'Invalid product type specification.' });
        await removeUploadedFiles(files);
        return;
      }
      data.productType = body.productType;
    }
    if (body.subscriptionDuration !== undefined) {
      if (!durations.includes(body.subscriptionDuration)) {
        res.status(400).json({ success: false, message: 'Invalid subscription duration.' });
        await removeUploadedFiles(files);
        return;
      }
      data.subscriptionDuration = body.subscriptionDuration;
    }
    if (body.deliveryMethod !== undefined) {
      if (!deliveryMethods.includes(body.deliveryMethod)) {
        res.status(400).json({ success: false, message: 'Invalid delivery method.' });
        await removeUploadedFiles(files);
        return;
      }
      data.deliveryMethod = body.deliveryMethod;
    }
    if (body.inStock !== undefined && body.stock === undefined) {
      const requestedAvailability = body.inStock === true || body.inStock === 'true' || body.inStock === 'on';
      data.inStock = requestedAvailability && existing.stock > 0;
    }
    if (files.length) data.pictures = files.map((file) => `/uploads/${file.filename}`);

    if (!Object.keys(data).length) {
      res.status(400).json({ success: false, message: 'No product changes were provided.' });
      return;
    }

    let updated;
    try {
      updated = await prisma.product.update({ where: { id }, data });
    } catch (error) {
      await removeUploadedFiles(files);
      throw error;
    }
    if (files.length && existing.pictures.length) {
      const replacedFiles = existing.pictures
        .filter((url) => url.startsWith('/uploads/'))
        .map((url) => path.join(UPLOAD_DIR, path.basename(url)));
      await Promise.all(replacedFiles.map((filePath) => fs.unlink(filePath).catch((error) => {
        console.error(`[product.update.cleanup] Failed to remove ${filePath}:`, error);
      })));
    }

    res.status(200).json({
      success: true,
      message: 'Product record updated successfully.',
      product: updated,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** DELETE /api/products/:id */
export async function deleteProduct(req: Request, res: Response): Promise<void> {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      res.status(400).json({ success: false, message: 'Invalid product ID.' });
      return;
    }

    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) {
      res.status(404).json({ success: false, message: 'Product record not found.' });
      return;
    }

    // Delete associated local files from public/uploads
    if (product.pictures && product.pictures.length > 0) {
      await Promise.allSettled(
        product.pictures.map(async (url) => {
          // url format: /uploads/filename.jpg
          const cleanPath = url.startsWith('/') ? url.slice(1) : url;
          const absolutePath = path.join(UPLOAD_DIR, path.basename(cleanPath));
          try {
            await fs.unlink(absolutePath);
          } catch {
            // Ignore if file doesn't exist
          }
        })
      );
    }

    await prisma.product.delete({ where: { id } });

    res.status(200).json({
      success: true,
      message: 'Product and associated asset photography purged successfully.',
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** GET /api/products/category/:category */
export async function getProductsByCategory(req: Request, res: Response): Promise<void> {
  try {
    const { category } = req.params;

    if (!['Streaming', 'Gaming', 'Software', 'Other'].includes(category)) {
      res.status(400).json({ success: false, message: 'Invalid category classification.' });
      return;
    }

    const products = await prisma.product.findMany({
      where: { category },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

/** GET /api/products/search?q=... */
export async function searchProducts(req: Request, res: Response): Promise<void> {
  try {
    const q = req.query.q as string | undefined;

    if (!q || !q.trim()) {
      res.status(400).json({ success: false, message: 'Search parameter "q" is required.' });
      return;
    }

    const products = await prisma.product.findMany({
      where: {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { desc: { contains: q, mode: 'insensitive' } },
          { platform: { contains: q, mode: 'insensitive' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}
