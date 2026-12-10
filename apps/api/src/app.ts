import Fastify, { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { issueToken, isUuid, verifyToken } from './auth.js';
import { withCtx, type Tx } from './db.js';

export type Config = { pool: pg.Pool; sessionSecret: string; enableDevLogin: boolean };

const zUuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'uuid inválido');

type Role = 'tenant_admin' | 'tenant_professional' | 'client_admin' | 'client_viewer';

declare module 'fastify' {
  interface FastifyRequest {
    userId?: string;
    tenantId?: string;
    role?: Role;
  }
}

// Matriz de permissões do servidor (o banco reforça com RLS).
export const PERMISSIONS: Record<string, Role[]> = {
  'companies:read': ['tenant_admin', 'tenant_professional', 'client_admin', 'client_viewer'],
  'companies:write': ['tenant_admin'],
  'workers:read': ['tenant_admin', 'tenant_professional', 'client_admin', 'client_viewer'],
  'workers:write': ['tenant_admin', 'tenant_professional', 'client_admin'],
  'members:read': ['tenant_admin'],
};

export function buildApp(cfg: Config) {
  const app = Fastify({ logger: false });
  const { pool } = cfg;

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid_input', issues: err.issues });
    if (err.code === '42501') return reply.code(403).send({ error: 'forbidden' }); // violação de RLS
    if (err.code === '23505') return reply.code(409).send({ error: 'conflict' });
    if (err.code === '23503') return reply.code(422).send({ error: 'invalid_reference' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'internal_error' }); // nunca expõe detalhes internos
  });

  // --- autenticação -------------------------------------------------------
  async function authenticate(req: FastifyRequest, reply: FastifyReply) {
    const h = req.headers.authorization;
    const userId = verifyToken(h?.startsWith('Bearer ') ? h.slice(7) : undefined, cfg.sessionSecret);
    if (!userId) return reply.code(401).send({ error: 'unauthenticated' });
    req.userId = userId;
  }

  // --- tenant: o header é só uma ESCOLHA; a autorização vem da membership ---
  async function resolveTenant(req: FastifyRequest, reply: FastifyReply) {
    const tenantId = req.headers['x-tenant-id'];
    if (!isUuid(tenantId)) return reply.code(400).send({ error: 'tenant_required' });
    const role = await withCtx(pool, { userId: req.userId!, tenantId }, async (tx) => {
      const r = await tx.query<{ role: Role | null }>('SELECT app.member_role() AS role');
      return r.rows[0].role;
    });
    // Mesmo código para "tenant inexistente" e "sem acesso": não revela existência.
    if (!role) return reply.code(403).send({ error: 'forbidden' });
    req.tenantId = tenantId;
    req.role = role;
  }

  const can = (perm: string) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!PERMISSIONS[perm]?.includes(req.role!)) return reply.code(403).send({ error: 'forbidden' });
  };

  const tenantRoute = (perm: string) => ({ preHandler: [authenticate, resolveTenant, can(perm)] });
  const tx = <T>(req: FastifyRequest, fn: (t: Tx) => Promise<T>) =>
    withCtx(pool, { userId: req.userId!, tenantId: req.tenantId }, fn);

  async function audit(t: Tx, req: FastifyRequest, action: string, entity: string, entityId: string) {
    await t.query(
      'INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id) VALUES ($1,$2,$3,$4,$5)',
      [req.tenantId ?? null, req.userId, action, entity, entityId],
    );
  }

  // --- rotas --------------------------------------------------------------
  app.get('/health', async () => ({ ok: true }));

  if (cfg.enableDevLogin) {
    // SOMENTE desenvolvimento: login por e-mail sem senha, com usuários fictícios.
    app.post('/auth/dev-login', async (req, reply) => {
      const { email } = z.object({ email: z.string().email() }).parse(req.body);
      // users tem RLS: sem contexto o app não lê; usa função de lookup restrita.
      const id = await lookupUserByEmail(pool, email.toLowerCase());
      if (!id) return reply.code(401).send({ error: 'unauthenticated' });
      return { token: issueToken(id, cfg.sessionSecret) };
    });
  }

  app.get('/me', { preHandler: authenticate }, async (req) =>
    withCtx(pool, { userId: req.userId! }, async (t) => {
      const u = await t.query('SELECT id, email, name, is_platform_admin FROM users WHERE id = app.current_user_id()');
      const m = await t.query('SELECT * FROM app.my_memberships()');
      return { user: u.rows[0], memberships: m.rows };
    }));

  app.get('/companies', tenantRoute('companies:read'), async (req) =>
    tx(req, async (t) => {
      const r = await t.query(
        `SELECT c.id, c.name, c.cnpj, c.status,
                (SELECT count(*)::int FROM workers w WHERE w.company_id = c.id AND w.status = 'active') AS workers
         FROM client_companies c ORDER BY c.name`);
      return { items: r.rows };
    }));

  app.get('/companies/:id', tenantRoute('companies:read'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const row = await tx(req, async (t) =>
      (await t.query('SELECT id, name, cnpj, status FROM client_companies WHERE id = $1', [id])).rows[0]);
    // RLS filtra registros de outro tenant/cliente → 404 (não revela existência)
    return row ?? reply.code(404).send({ error: 'not_found' });
  });

  app.post('/companies', tenantRoute('companies:write'), async (req, reply) => {
    const body = z.object({
      name: z.string().trim().min(2).max(200),
      cnpj: z.string().regex(/^\d{14}$/).optional(),
    }).strict().parse(req.body); // .strict(): tenant_id do cliente é REJEITADO
    const row = await tx(req, async (t) => {
      // TODO(etapa 4): verificar limite do plano com lock (SELECT ... FOR UPDATE na assinatura).
      const r = await t.query(
        `INSERT INTO client_companies (tenant_id, name, cnpj) VALUES (app.current_tenant_id(), $1, $2)
         RETURNING id, name, cnpj, status`, [body.name, body.cnpj ?? null]);
      await audit(t, req, 'company.create', 'client_company', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(row);
  });

  app.get('/workers', tenantRoute('workers:read'), async (req) => {
    const q = z.object({
      companyId: zUuid.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(req.query);
    return tx(req, async (t) => {
      const where = q.companyId ? 'WHERE w.company_id = $1' : '';
      const args: unknown[] = q.companyId ? [q.companyId] : [];
      const total = (await t.query(`SELECT count(*)::int AS n FROM workers w ${where}`, args)).rows[0].n;
      const r = await t.query(
        `SELECT w.id, w.name, w.job_title, w.status, c.name AS company
         FROM workers w JOIN client_companies c ON c.id = w.company_id ${where}
         ORDER BY w.name LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`, args);
      return { items: r.rows, total, page: q.page, pageSize: q.pageSize };
    });
  });

  app.post('/workers', tenantRoute('workers:write'), async (req, reply) => {
    const body = z.object({
      companyId: zUuid,
      name: z.string().trim().min(2).max(200),
      jobTitle: z.string().trim().max(120).optional(),
    }).strict().parse(req.body);
    const row = await tx(req, async (t) => {
      const r = await t.query(
        `INSERT INTO workers (tenant_id, company_id, name, job_title)
         VALUES (app.current_tenant_id(), $1, $2, $3) RETURNING id, name, job_title, status`,
        [body.companyId, body.name, body.jobTitle ?? null]);
      await audit(t, req, 'worker.create', 'worker', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(row);
  });

  app.get('/members', tenantRoute('members:read'), async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT u.id, u.name, u.email, m.role, m.status FROM memberships m
         JOIN users u ON u.id = m.user_id WHERE m.tenant_id = app.current_tenant_id() ORDER BY u.name`)).rows,
    })));

  return app;
}

async function lookupUserByEmail(pool: pg.Pool, email: string): Promise<string | null> {
  const r = await pool.query<{ id: string | null }>('SELECT app.user_id_by_email($1) AS id', [email]);
  return r.rows[0]?.id ?? null;
}
