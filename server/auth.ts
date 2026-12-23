import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { SafeUser, User, UserRole } from './types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface TokenPayload {
  sub: string;
  role: UserRole;
  name: string;
  organizationId?: string;
  exp: number;
}

export function signSessionToken(user: User | SafeUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    role: user.role,
    name: user.name,
    organizationId: user.organizationId,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12, // 12h
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, sig] = parts;
  if (!encodedPayload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.role || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function toSafeUser(user: User): SafeUser {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    phone: user.phone,
    email: user.email,
    organizationId: user.organizationId,
    branchId: user.branchId,
    assignedCounter: user.assignedCounter,
    assignedServiceIds: user.assignedServiceIds,
    active: user.active,
    createdAt: user.createdAt,
  };
}

// In-memory OTP store with TTL and max attempts
interface OtpEntry {
  code: string;
  name: string;
  expiresAt: number;
  attempts: number;
}
const otpStore = new Map<string, OtpEntry>();

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '').trim();
}

export function createOtpForPhone(rawPhone: string, name: string): { code: string; expiresAt: number } {
  const phone = normalizePhone(rawPhone);
  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = Date.now() + 5 * 60 * 1000;
  otpStore.set(phone, { code, name: name.trim(), expiresAt, attempts: 0 });
  return { code, expiresAt };
}

export function verifyOtpForPhone(rawPhone: string, code: string): { valid: boolean; name?: string; reason?: string } {
  const phone = normalizePhone(rawPhone);
  const entry = otpStore.get(phone);
  if (!entry) return { valid: false, reason: 'No verification code requested for this phone number.' };
  if (Date.now() > entry.expiresAt) {
    otpStore.delete(phone);
    return { valid: false, reason: 'Verification code expired. Please request a new code.' };
  }
  entry.attempts += 1;
  if (entry.attempts > 5) {
    otpStore.delete(phone);
    return { valid: false, reason: 'Too many invalid attempts. Please request a new code.' };
  }
  if (!safeEqual(entry.code, code.trim())) {
    return { valid: false, reason: 'Incorrect verification code.' };
  }
  otpStore.delete(phone);
  return { valid: true, name: entry.name };
}

export interface AuthedRequest extends Request {
  auth?: TokenPayload;
}

export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const raw = extractBearer(req);
  if (!raw) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const payload = verifySessionToken(raw);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.auth = payload;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'You do not have permission for this action.' });
      return;
    }
    next();
  };
}
