import { Router } from 'express';
import {
  getProducts,
  getPublicProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  getProductsByCategory,
  searchProducts,
} from '../controllers/product.controller';
import { requireAdmin } from '../middleware/auth';
import { requireApiKey } from '../middleware/apiKey';
import { uploadImages } from '../middleware/upload';

const router = Router();

// Public / External catalog endpoints
router.get('/all', requireApiKey, getPublicProducts);
router.get('/search', searchProducts);
router.get('/category/:category', getProductsByCategory);

// Dashboard catalog endpoints (Authenticated or open list)
router.get('/', getProducts);
router.get('/:id', getProductById);

// Protected mutation endpoints
router.post('/', requireAdmin, uploadImages.array('pictures', 10), createProduct);
router.post('/upload', requireAdmin, uploadImages.array('pictures', 10), createProduct);
router.put('/:id', requireAdmin, uploadImages.array('pictures', 10), updateProduct);
router.delete('/:id', requireAdmin, deleteProduct);

export default router;
