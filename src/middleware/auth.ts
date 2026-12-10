import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isDeviceSessionRevoked, normalizePlatform } from '../db/sync-repository.ts';

export type TokenVerifier = (token: string) => Promise<DecodedIdToken>;

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  deviceContext?: {
    deviceId: string | null;
    platform: 'web' | 'android' | 'ios';
  };
}

export function createRequireAuth(customVerifier?: TokenVerifier) {
  const verifyToken: TokenVerifier =
    customVerifier || ((token: string) => adminAuth.verifyIdToken(token));

  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized: Empty authentication token' });
    }

    try {
      const decodedToken = await verifyToken(token);
      const rawDeviceId = req.headers['x-device-id'];
      const deviceId =
        typeof rawDeviceId === 'string' && rawDeviceId.trim()
          ? rawDeviceId.trim().slice(0, 128)
          : null;
      const platform = normalizePlatform(req.headers['x-device-platform']);

      if (
        deviceId &&
        (await isDeviceSessionRevoked(decodedToken.uid, deviceId, decodedToken.auth_time))
      ) {
        return res.status(401).json({
          error: 'This device session was revoked. Please sign in again.',
          code: 'DEVICE_REVOKED',
        });
      }

      req.user = decodedToken;
      req.deviceContext = { deviceId, platform };
      next();
    } catch (error) {
      console.error('Error verifying Firebase ID token:', error);
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
    }
  };
}

export const requireAuth = createRequireAuth();

