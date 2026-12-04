import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { signToken } from '../lib/jwt';
import { AuthenticatedRequest } from '../middleware/auth';
import { hashPassword, verifyPassword } from '../lib/password';

/** POST /api/auth/register */
export async function register(req: Request, res: Response): Promise<void> {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
    res.status(400).json({
      success: false,
      message: 'Provide a name, valid email, and password with at least 8 characters.',
    });
    return;
  }

  try {
    const existing = await prisma.account.findUnique({ where: { email } });
    if (existing) {
      res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }

    const account = await prisma.account.create({
      data: {
        email,
        password: await hashPassword(password),
        role: 'customer',
        customer: { create: { name, email } },
      },
      include: { customer: { select: { id: true, name: true } } },
    });
    const token = signToken({ sub: email, role: account.role });

    res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: { id: account.customer.id, name: account.customer.name, email, role: account.role },
    });
  } catch (error: any) {
    if (error.code === 'P2002') {
      res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }
    console.error('[auth.register]', error);
    res.status(500).json({ success: false, message: 'Account registration failed.' });
  }
}

/** POST /api/auth/login */
export async function login(req: Request, res: Response): Promise<void> {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({
        success: false,
        message: 'Email and password are required.',
      });
      return;
    }

    // Look up user in Customer table
    const user = await prisma.account.findUnique({
      where: { email },
      include: { customer: { select: { id: true, name: true } } },
    });

    if (!user || !user.password || !(await verifyPassword(password, user.password))) {
      res.status(401).json({
        success: false,
        message: 'Authentication rejected: Invalid email or password.',
      });
      return;
    }

    if (!user.password.startsWith('scrypt$')) {
      await prisma.account.update({
        where: { id: user.id },
        data: { password: await hashPassword(password) },
      });
    }

    const token = signToken({ sub: email, role: user.role });

    // Set cookie for browser sessions
    res.cookie('token', token, {
      path: '/',
      maxAge: 8 * 60 * 60 * 1000, // 8 hours in ms
      sameSite: 'lax',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
    });

    res.status(200).json({
      success: true,
      message: 'Authentication successful.',
      token,
      user: {
        id: user.customer.id,
        name: user.customer.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error: any) {
    console.error('[auth.login]', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Internal authentication server error.',
    });
  }
}

/** POST /api/auth/logout */
export function logout(_req: Request, res: Response): void {
  res.clearCookie('token', { path: '/' });
  res.status(200).json({
    success: true,
    message: 'Session terminated successfully.',
  });
}

/** GET /api/auth/me */
export async function getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Unauthenticated.' });
      return;
    }

    const account = await prisma.account.findUnique({
      where: { email: req.user.sub },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, city: true, address: true },
        },
      },
    });

    if (!account) {
      res.status(401).json({ success: false, message: 'Account no longer exists.' });
      return;
    }
    res.status(200).json({
      success: true,
      user: { ...account.customer, email: account.email, role: account.role },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}
