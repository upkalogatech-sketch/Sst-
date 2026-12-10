// Senhas (scrypt) e tokens de sessão assinados.
// Token: "<sessionId>.<expEpoch>.<hmac>". O id da sessão é conferido no banco
// a cada requisição, então logout/revogação valem imediatamente.
import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

// ------------------------------------------------------------------ senhas
const N = 16384, R = 8, P = 1, LEN = 64;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${h.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, { N: +n, r: +r, p: +p });
  return timingSafeEqual(expected, got);
}

// Usado quando o e-mail não existe, para o tempo de resposta não revelar isso.
export const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

// ------------------------------------------------------------------ tokens
function sign(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueToken(sessionId: string, secret: string, ttlSeconds: number) {
  const payload = `${sessionId}.${Math.floor(Date.now() / 1000) + ttlSeconds}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyToken(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [sid, exp, sig] = parts;
  if (!isUuid(sid) || !/^\d+$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${sid}.${exp}`, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return sid;
}

// ------------------------------------------------------------------ utilidades
export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Limite simples de tentativas de login (memória do processo).
// Em produção com várias instâncias, trocar por Redis/banco.
export class LoginLimiter {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(private max = 5, private windowMs = 15 * 60_000) {}
  blocked(key: string) {
    const h = this.hits.get(key);
    return !!h && h.n >= this.max && h.until > Date.now();
  }
  fail(key: string) {
    const h = this.hits.get(key);
    if (!h || h.until < Date.now()) this.hits.set(key, { n: 1, until: Date.now() + this.windowMs });
    else h.n++;
  }
  reset(key: string) { this.hits.delete(key); }
}
