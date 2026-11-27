import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { HotelRepository } from '../db/database.ts';
import type { AuthRole, AuthUser } from '../types.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authTokenId?: string;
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
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signTokenPayload(payloadB64: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken(
  repo: HotelRepository,
  user: AuthUser
): string {
  const tokenId = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  repo.createSession({
    token_id: tokenId,
    user_json: JSON.stringify(user),
    role: user.role,
    staff_id: user.staff_id ?? null,
    expires_at: expiresAt,
  });

  const payload = Buffer.from(
    JSON.stringify({ tid: tokenId, exp: expiresAt })
  ).toString('base64url');
  const sig = signTokenPayload(payload);
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  repo: HotelRepository,
  token: string
): { user: AuthUser; tokenId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = signTokenPayload(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  let parsed: { tid?: string; exp?: string };
  try {
    parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { tid?: string; exp?: string };
  } catch {
    return null;
  }

  if (!parsed.tid) return null;
  const session = repo.getValidSession(parsed.tid);
  if (!session) return null;

  try {
    const user = JSON.parse(session.user_json) as AuthUser;
    return { user, tokenId: parsed.tid };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function createAuthMiddleware(repo: HotelRepository) {
  return function requireAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const verified = verifySessionToken(repo, token);
    if (!verified) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    req.authUser = verified.user;
    req.authTokenId = verified.tokenId;
    next();
  };
}

export function requireRole(...allowedRoles: AuthRole[]) {
  return function roleGuard(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Access denied for your account role.',
      });
      return;
    }
    next();
  };
}
