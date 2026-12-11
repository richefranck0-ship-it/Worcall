import crypto from 'crypto';

const runtimeFallbackSecret = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || runtimeFallbackSecret;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateDeviceToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `WC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(code: string): string {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyRecoveryCode(code: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const normalized = normalizeRecoveryCode(code);
  const derived = crypto.scryptSync(normalized, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signDeviceCookie(worldNumber: string, deviceToken: string): string {
  const payload = `${worldNumber}.${deviceToken}`;
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

export function parseDeviceCookie(
  rawValue: string | undefined
): { worldNumber: string; deviceToken: string } | null {
  if (!rawValue) return null;
  const parts = rawValue.split('.');
  if (parts.length !== 3) return null;
  const [worldNumber, deviceToken] = parts;
  if (!/^\d{6,10}[A-Z]$/.test(worldNumber)) return null;
  if (!/^[a-f0-9]{64}$/.test(deviceToken)) return null;
  return { worldNumber, deviceToken };
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateWakeToken(
  worldNumber: string,
  deviceTokenHash: string
): string {
  const sig = crypto
    .createHmac('sha256', deviceTokenHash)
    .update(`wake:${worldNumber}`)
    .digest('hex');
  return `${worldNumber}.${sig}`;
}

export function parseWakeToken(
  rawToken: string | undefined
): { worldNumber: string; sig: string } | null {
  if (!rawToken) return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) return null;
  const [worldNumber, sig] = parts;
  if (!/^\d{6,10}[A-Z]$/.test(worldNumber)) return null;
  if (!/^[a-f0-9]{64}$/.test(sig)) return null;
  return { worldNumber, sig };
}

export function verifyWakeToken(
  rawToken: string | undefined,
  expectedDeviceTokenHash: string
): boolean {
  const parsed = parseWakeToken(rawToken);
  if (!parsed) return false;
  const expected = generateWakeToken(parsed.worldNumber, expectedDeviceTokenHash);
  return timingSafeHexEquals(`${parsed.worldNumber}.${parsed.sig}`, expected);
}
