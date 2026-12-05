import { Router } from 'express';
import { getCart, getFavorites, replaceCart, replaceFavorites } from '../controllers/account.controller';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.get('/cart', requireAuth, getCart);
router.put('/cart', requireAuth, replaceCart);
router.get('/favorites', requireAuth, getFavorites);
router.put('/favorites', requireAuth, replaceFavorites);

export default router;
