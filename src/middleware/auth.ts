import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  findPhoneAccountByNumber,
  upsertAdminUser,
} from '../db/repository.ts';
import {
  parseCookies,
  parseDeviceCookie,
  sha256Hex,
  timingSafeHexEquals,
} from '../server/crypto.ts';

export interface AdminAuthRequest extends Request {
  adminUser?: DecodedIdToken;
}

export interface DeviceAuthRequest extends Request {
  worldNumber?: string;
  deviceTokenHash?: string;
}

export const requireAdminAuth = async (
  req: AdminAuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentification administrateur requise.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || '';
    if (!email) {
      return res.status(403).json({ error: 'Adresse e-mail requise.' });
    }

    const dbUser = await upsertAdminUser(
      decoded.uid,
      email,
      typeof decoded.name === 'string' ? decoded.name : undefined
    );

    const configuredAdminEmail = (
      process.env.ADMIN_EMAIL || 'florentinehoussou4@gmail.com'
    ).toLowerCase();

    if (
      dbUser.role !== 'admin' &&
      email.toLowerCase() !== configuredAdminEmail
    ) {
      return res.status(403).json({
        error: 'Accès refusé. Compte administrateur non autorisé.',
      });
    }

    req.adminUser = decoded;
    next();
  } catch (error) {
    console.error('Admin token verification failed:', error);
    return res.status(401).json({ error: 'Session administrateur invalide ou expirée.' });
  }
};

export const requireDeviceAuth = async (
  req: DeviceAuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const parsed = parseDeviceCookie(cookies['wc_device']);
    if (!parsed) {
      return res.status(401).json({ error: 'Appareil non authentifié.' });
    }

    const account = await findPhoneAccountByNumber(parsed.worldNumber);
    if (!account) {
      return res.status(401).json({ error: 'Numéro WORLD CALL introuvable.' });
    }

    const incomingHash = sha256Hex(parsed.deviceToken);
    if (!timingSafeHexEquals(incomingHash, account.deviceTokenHash)) {
      return res.status(403).json({
        error: 'Cet appareil n’est plus autorisé pour ce numéro.',
      });
    }

    if (account.isSuspended) {
      return res.status(403).json({
        error: 'Ce numéro a été suspendu par un administrateur.',
      });
    }

    req.worldNumber = account.worldNumber;
    req.deviceTokenHash = account.deviceTokenHash;
    next();
  } catch (error) {
    console.error('Device auth verification failed:', error);
    return res.status(500).json({ error: 'Erreur de vérification de l’appareil.' });
  }
};

function normalizeHostHeader(value: string): string {
  return value.trim().toLowerCase().replace(/:(80|443)$/, '');
}

export const verifyCsrfHeader = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  const customHeader = req.headers['x-requested-with'];
  const origin = req.headers.origin;
  const hostCandidates = [
    ...(req.headers['x-forwarded-host'] || '').toString().split(','),
    ...(req.headers.host || '').toString().split(','),
  ]
    .map(normalizeHostHeader)
    .filter(Boolean);

  if (origin && hostCandidates.length > 0) {
    try {
      const originHost = normalizeHostHeader(new URL(origin).host);
      if (!hostCandidates.includes(originHost)) {
        return res.status(403).json({ error: 'Origine de requête non autorisée.' });
      }
    } catch {
      return res.status(403).json({ error: 'En-tête Origin invalide.' });
    }
  }

  if (customHeader !== 'WorldCall') {
    return res.status(403).json({ error: 'En-tête de sécurité manquant.' });
  }

  next();
};
