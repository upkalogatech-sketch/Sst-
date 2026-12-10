// Utilitários de teste. Requer banco com seed: npm run db:reset (na raiz).
import { buildApp } from '../src/app.js';
import { createPool } from '../src/db.js';

export const SECRET = 'test-secret-0123456789abcdef0123456789';
const url = process.env.TEST_DATABASE_URL ?? 'postgres://prospecta_app:dev-app@localhost:5432/prospecta';
export const pool = createPool(url);
export const app = buildApp({ pool, sessionSecret: SECRET, enableDevLogin: true });

export const ALFA = '11111111-1111-1111-1111-111111111111';
export const BETA = '22222222-2222-2222-2222-222222222222';
export const METALURGICA = 'c0000000-0000-0000-0000-000000000001';
export const CONSTRUTORA = 'c0000000-0000-0000-0000-000000000002';
export const LOGISTICA_BETA = 'c0000000-0000-0000-0000-000000000003';
export const LUVA = 'f0000000-0000-0000-0000-000000000001';
export const OCULOS_VENCIDO = 'f0000000-0000-0000-0000-000000000003';
export const BOTINA_BETA = 'f0000000-0000-0000-0000-000000000004';
export const EMAIL = {
  ana: 'ana@alfa.test', bruno: 'bruno@beta.test', carla: 'carla@metalurgica.test', root: 'admin@prospecta.test',
};

const tokens = new Map<string, string>();
export async function login(email: string) {
  if (!tokens.has(email)) {
    const r = await app.inject({ method: 'POST', url: '/auth/dev-login', payload: { email } });
    if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.statusCode}`);
    tokens.set(email, r.json().token);
  }
  return tokens.get(email)!;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export async function call(who: string | null, method: Method, url: string, tenant?: string, payload?: object) {
  return app.inject({
    method, url, payload,
    headers: {
      ...(who ? { authorization: `Bearer ${await login(who)}` } : {}),
      ...(tenant ? { 'x-tenant-id': tenant } : {}),
    },
  });
}

export const uniq = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
