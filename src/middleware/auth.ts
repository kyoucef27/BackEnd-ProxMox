import { Request, Response, NextFunction } from 'express';
import { extractToken, verifyToken, JWTPayload } from '../lib/jwt';
import { prisma } from '../lib/prisma';

export interface AuthenticatedRequest extends Request {
  user?: JWTPayload;
}

/** Express middleware to enforce JWT authentication */
export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const token = extractToken(req);

  if (!token) {
    res.status(401).json({
      success: false,
      message: 'Authentication required: Missing authorization token or cookie.',
    });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({
      success: false,
      message: 'Authentication failed: Invalid or expired token.',
    });
    return;
  }

  try {
    const account = await prisma.account.findUnique({
      where: { email: payload.sub },
      select: { role: true },
    });
    if (!account) {
      res.status(401).json({ success: false, message: 'Authenticated account no longer exists.' });
      return;
    }
    req.user = { ...payload, role: account.role };
    next();
  } catch (error) {
    console.error('[auth.requireAuth]', error);
    res.status(500).json({ success: false, message: 'Could not verify the authenticated account.' });
  }
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Administrator access is required.' });
      return;
    }
    next();
  });
}
