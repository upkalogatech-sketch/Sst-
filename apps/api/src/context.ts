// Peças compartilhadas pelas rotas: autenticação, resolução de tenant,
// permissões e transação com contexto de segurança.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { isUuid, verifyToken } from './auth.js';
import { withCtx, type Tx } from './db.js';

export type Role = 'tenant_admin' | 'tenant_professional' | 'client_admin' | 'client_viewer';

declare module 'fastify' {
  interface FastifyRequest {
    userId?: string;
    sessionId?: string;
    tenantId?: string;
    role?: Role;
  }
}

export const zUuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'uuid inválido');

const ALL: Role[] = ['tenant_admin', 'tenant_professional', 'client_admin', 'client_viewer'];
const STAFF: Role[] = ['tenant_admin', 'tenant_professional'];

// Matriz de permissões do servidor. O banco reforça cada uma com RLS.
export const PERMISSIONS = {
  'companies:read': ALL,
  'companies:write': ['tenant_admin'],
  'workers:read': ALL,
  'workers:write': [...STAFF, 'client_admin'],
  'members:manage': ['tenant_admin'],
  'usage:read': ['tenant_admin'],
  'ppe:read': ALL,
  'ppe:catalog': STAFF,
  'ppe:operate': [...STAFF, 'client_admin'],
  'pgr:read': ALL,
  'pgr:write': STAFF,
} satisfies Record<string, Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export type Config = {
  pool: pg.Pool;
  sessionSecret: string;
  enableDevLogin: boolean;
  sessionTtlSeconds?: number;
  appUrl?: string;
};

export function makeContext(cfg: Config) {
  const { pool } = cfg;

  async function authenticate(req: FastifyRequest, reply: FastifyReply) {
    const h = req.headers.authorization;
    const sid = verifyToken(h?.startsWith('Bearer ') ? h.slice(7) : undefined, cfg.sessionSecret);
    const userId = sid
      ? (await pool.query<{ id: string | null }>('SELECT app.session_user_id($1) AS id', [sid])).rows[0].id
      : null;
    if (!userId) return reply.code(401).send({ error: 'unauthenticated' });
    req.userId = userId;
    req.sessionId = sid!;
  }

  // Autenticação opcional (ex.: aceite de convite por quem já tem conta).
  async function optionalAuth(req: FastifyRequest) {
    const h = req.headers.authorization;
    if (!h) return;
    const sid = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : undefined, cfg.sessionSecret);
    if (!sid) return;
    const r = await pool.query<{ id: string | null }>('SELECT app.session_user_id($1) AS id', [sid]);
    if (r.rows[0].id) { req.userId = r.rows[0].id; req.sessionId = sid; }
  }

  // O header X-Tenant-Id é só uma ESCOLHA; a autorização vem da membership.
  async function resolveTenant(req: FastifyRequest, reply: FastifyReply) {
    const tenantId = req.headers['x-tenant-id'];
    if (!isUuid(tenantId)) return reply.code(400).send({ error: 'tenant_required' });
    const role = await withCtx(pool, { userId: req.userId!, tenantId }, async (t) =>
      (await t.query<{ role: Role | null }>('SELECT app.member_role() AS role')).rows[0].role);
    // Mesma resposta para "tenant inexistente" e "sem acesso".
    if (!role) return reply.code(403).send({ error: 'forbidden' });
    req.tenantId = tenantId;
    req.role = role;
  }

  const can = (perm: Permission) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!(PERMISSIONS[perm] as Role[]).includes(req.role!)) return reply.code(403).send({ error: 'forbidden' });
  };

  async function requirePlatformAdmin(req: FastifyRequest, reply: FastifyReply) {
    const ok = await withCtx(pool, { userId: req.userId! }, async (t) =>
      (await t.query<{ ok: boolean }>('SELECT app.is_platform_admin() AS ok')).rows[0].ok);
    if (!ok) return reply.code(403).send({ error: 'forbidden' });
  }

  const tenantRoute = (perm: Permission) => ({ preHandler: [authenticate, resolveTenant, can(perm)] });
  const platformRoute = { preHandler: [authenticate, requirePlatformAdmin] };
  const authed = { preHandler: [authenticate] };

  const tx = <T>(req: FastifyRequest, fn: (t: Tx) => Promise<T>) =>
    withCtx(pool, { userId: req.userId!, tenantId: req.tenantId }, fn);

  async function audit(t: Tx, req: FastifyRequest, action: string, entity: string, entityId: string | null) {
    await t.query(
      'INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id) VALUES ($1,$2,$3,$4,$5)',
      [req.tenantId ?? null, req.userId, action, entity, entityId],
    );
  }

  return { cfg, pool, authenticate, optionalAuth, tenantRoute, platformRoute, authed, tx, audit };
}

export type Ctx = ReturnType<typeof makeContext>;

export function paging(q: unknown) {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(q ?? {});
}
