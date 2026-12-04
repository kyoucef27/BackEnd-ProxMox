import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import { env } from './config/env';
import authRoutes from './routes/auth.routes';
import productRoutes from './routes/product.routes';
import orderRoutes from './routes/order.routes';
import accountRoutes from './routes/account.routes';
import { UPLOAD_DIR } from './middleware/upload';
import { prisma } from './lib/prisma';

const app = express();

// ==========================================
// Middleware Pipeline
// ==========================================

// CORS configuration supporting credentials from frontend
const allowedOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (such as mobile apps or curl)
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin '${origin}' is not allowed by CORS.`));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-api-key', 'Cookie'],
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Serve local media uploads statically
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/public/uploads', express.static(UPLOAD_DIR));

// Request logger in dev
if (process.env.NODE_ENV !== 'test') {
  app.use((req, _res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
    next();
  });
}

// ==========================================
// Routes
// ==========================================

// Health checks are used by HAProxy to remove unhealthy backend nodes.
const healthCheck = async (_req: Request, res: Response): Promise<void> => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: 'healthy' });
  } catch (error) {
    console.error('[healthCheck] Database query failed:', error);
    res.status(503).json({ status: 'unhealthy', message: 'Database unavailable.' });
  }
};
app.get('/health', healthCheck);
app.get('/api/health', healthCheck);

// Mounted feature routers
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/order', orderRoutes);
app.use('/api/account', accountRoutes);

// 404 Handler for undefined routes
app.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: `Endpoint '${req.method} ${req.originalUrl}' does not exist on this server.`,
  });
});

// Global Error Handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Unhandled Error]', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal server error occurred.',
    stack: env.NODE_ENV === 'development' ? err.stack : undefined,
  });
});

// ==========================================
// Server Bootstrap
// ==========================================

const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`
  ══════════════════════════════════════════════════════════
  ✦ VELURIAN STANDALONE BACKEND RUNNING
  ══════════════════════════════════════════════════════════
  ► Bind Address:   ${env.HOST}:${env.PORT}
  ► Health Check:   /health
  ► Auth Router:    /api/auth
  ► Products API:   /api/products
  ► Orders API:     /api/order
  ► Static Uploads: /uploads/
  ══════════════════════════════════════════════════════════
  `);
});

export { app, server };
