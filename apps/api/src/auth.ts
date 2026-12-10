// Tokens de sessão assinados com HMAC-SHA256: "<userId>.<expEpoch>.<assinatura>".
// Provisório: substituir por provedor de identidade (OIDC) antes de produção.
import { createHmac, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sign(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueToken(userId: string, secret: string, ttlSeconds = 8 * 3600) {
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + ttlSeconds}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyToken(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!UUID.test(userId) || !/^\d+$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${userId}.${exp}`, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return userId;
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
