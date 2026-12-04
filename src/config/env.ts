import dotenv from 'dotenv';
import path from 'path';

// Load .env from backend directory root
dotenv.config({ path: path.join(__dirname, '../../.env') });

export const env = {
  HOST: process.env.HOST || '0.0.0.0',
  PORT: Number(process.env.PORT || 5000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  DATABASE_URL: process.env.DATABASE_URL || '',
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret-change-in-prod',
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || '',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  MY_SECRET_KEY: process.env.MY_SECRET_KEY || '',
};
