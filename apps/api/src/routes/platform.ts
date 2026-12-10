// Painel do superadmin: consultorias, planos, assinaturas e auditoria da plataforma.
// O superadmin NÃO lê dados de domínio das consultorias; vê só cadastro e contagens.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomToken, sha256 } from '../auth.js';
import { zUuid, type Ctx } from '../context.js';

const MODULES = ['epi', 'documentos', 'pgr', 'medicina', 'treinamentos', 'esocial', 'cipa', 'inspecoes'] as const;
const limit = z.number().int().min(0).max(1_000_000).nullable();

export function platformRoutes(app: FastifyInstance, { platformRoute, tx, audit }: Ctx) {
  app.get('/platform/tenants', platformRoute, async (req) =>
    tx(req, async (t) => ({ items: (await t.query('SELECT * FROM app.platform_tenants()')).rows })));

  // Onboarding: cria a consultoria, a assinatura em teste e o convite do administrador.
  app.post('/platform/tenants', platformRoute, async (req, reply) => {
    const b = z.object({
      name: z.string().trim().min(2).max(200),
      slug: z.string().regex(/^[a-z0-9-]{3,63}$/, 'use letras minúsculas, números e hífen'),
      planId: zUuid,
      adminEmail: z.string().email().max(200).transform((s) => s.toLowerCase()),
    }).strict().parse(req.body);
    const token = randomToken();
    const out = await tx(req, async (t) => {
      const tn = (await t.query(
        `INSERT INTO tenants (name, slug, status) VALUES ($1, $2, 'onboarding') RETURNING id, name, slug, status`,
        [b.name, b.slug])).rows[0];
      await t.query(`INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES ($1, $2, 'trialing')`, [tn.id, b.planId]);
      await t.query(
        `INSERT INTO invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, 'tenant_admin', $3, app.current_user_id(), now() + interval '7 days')`,
        [tn.id, b.adminEmail, sha256(token)]);
      await audit(t, req, 'platform.tenant.create', 'tenant', tn.id);
      return tn;
    });
    return reply.code(201).send({ ...out, adminInvitePath: `/convite/${token}` });
  });

  app.patch('/platform/tenants/:id', platformRoute, async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const b = z.object({
      status: z.enum(['onboarding', 'active', 'suspended', 'closed']).optional(),
      planId: zUuid.optional(),
      subscriptionStatus: z.enum(['trialing', 'active', 'past_due', 'suspended', 'canceled']).optional(),
    }).strict().parse(req.body);
    const ok = await tx(req, async (t) => {
      if (b.status) {
        const r = await t.query('UPDATE tenants SET status = $2 WHERE id = $1', [id, b.status]);
        if (!r.rowCount) return false;
      }
      if (b.planId || b.subscriptionStatus) {
        const r = await t.query(
          `UPDATE subscriptions SET plan_id = coalesce($2, plan_id), status = coalesce($3, status)
           WHERE tenant_id = $1 AND status IN ('trialing','active','past_due','suspended')`,
          [id, b.planId ?? null, b.subscriptionStatus ?? null]);
        if (!r.rowCount) return false;
      }
      await audit(t, req, 'platform.tenant.update', 'tenant', id);
      return true;
    });
    return ok ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.get('/platform/plans', platformRoute, async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT p.*, (SELECT count(*)::int FROM subscriptions s WHERE s.plan_id = p.id
                      AND s.status IN ('trialing','active','past_due','suspended')) AS tenants
         FROM plans p ORDER BY p.name`)).rows,
    })));

  app.post('/platform/plans', platformRoute, async (req, reply) => {
    const b = z.object({
      code: z.string().regex(/^[a-z0-9-]{2,40}$/),
      name: z.string().trim().min(2).max(100),
      maxCompanies: limit, maxWorkers: limit, maxUsers: limit,
      modules: z.array(z.enum(MODULES)).max(MODULES.length),
    }).strict().parse(req.body);
    const row = await tx(req, async (t) => {
      const r = await t.query(
        `INSERT INTO plans (code, name, max_companies, max_workers, max_users, modules)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [b.code, b.name, b.maxCompanies, b.maxWorkers, b.maxUsers, b.modules]);
      await audit(t, req, 'platform.plan.create', 'plan', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(row);
  });

  app.get('/platform/audit', platformRoute, async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT a.id, a.action, a.entity, a.entity_id, a.created_at, u.name AS actor
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.tenant_id IS NULL ORDER BY a.created_at DESC LIMIT 200`)).rows,
    })));
}
