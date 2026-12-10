// Login, sessões, convites, membros e escopos de empresa.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DUMMY_HASH, hashPassword, issueToken, LoginLimiter, randomToken, sha256, verifyPassword } from '../auth.js';
import { zUuid, type Ctx } from '../context.js';
import { withCtx } from '../db.js';

const ROLE = z.enum(['tenant_admin', 'tenant_professional', 'client_admin', 'client_viewer']);
const PASSWORD = z.string().min(10, 'mínimo de 10 caracteres').max(200);
const INVITE_TTL_DAYS = 7;

export function accessRoutes(app: FastifyInstance, ctx: Ctx) {
  const { pool, cfg, authed, optionalAuth, tenantRoute, tx, audit } = ctx;
  const ttl = cfg.sessionTtlSeconds ?? 8 * 3600;
  const limiter = new LoginLimiter();

  async function startSession(userId: string) {
    const sid = (await pool.query<{ id: string }>('SELECT app.create_session($1, $2) AS id', [userId, ttl])).rows[0].id;
    return issueToken(sid, cfg.sessionSecret, ttl);
  }

  // ---------------------------------------------------------------- login
  app.post('/auth/login', async (req, reply) => {
    const { email, password } = z.object({ email: z.string().email().max(200), password: z.string().max(200) })
      .parse(req.body);
    const key = `${email.toLowerCase()}|${req.ip}`;
    if (limiter.blocked(key)) return reply.code(429).send({ error: 'too_many_attempts' });
    const row = (await pool.query<{ user_id: string; password_hash: string }>(
      'SELECT * FROM app.login_lookup($1)', [email])).rows[0];
    // Sempre verifica um hash, mesmo sem usuário, para não revelar e-mails pelo tempo.
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) { limiter.fail(key); return reply.code(401).send({ error: 'invalid_credentials' }); }
    limiter.reset(key);
    return { token: await startSession(row.user_id) };
  });

  if (cfg.enableDevLogin) {
    // SOMENTE desenvolvimento: entra como usuário fictício sem senha.
    app.post('/auth/dev-login', async (req, reply) => {
      const { email } = z.object({ email: z.string().email() }).parse(req.body);
      const id = (await pool.query<{ id: string | null }>('SELECT app.user_id_by_email($1) AS id', [email])).rows[0].id;
      if (!id) return reply.code(401).send({ error: 'unauthenticated' });
      return { token: await startSession(id) };
    });
  }

  app.post('/auth/logout', authed, async (req) => {
    await withCtx(pool, { userId: req.userId! }, (t) => t.query('SELECT app.revoke_session($1)', [req.sessionId]));
    return { ok: true };
  });

  app.get('/me', authed, async (req) =>
    withCtx(pool, { userId: req.userId! }, async (t) => ({
      user: (await t.query('SELECT id, email, name, is_platform_admin FROM users WHERE id = app.current_user_id()')).rows[0],
      memberships: (await t.query('SELECT * FROM app.my_memberships()')).rows,
    })));

  // ---------------------------------------------------------------- convites (público)
  app.get('/invitations/by-token/:token', async (req, reply) => {
    const { token } = z.object({ token: z.string().min(20).max(100) }).parse(req.params);
    const row = (await pool.query('SELECT * FROM app.invitation_preview($1)', [sha256(token)])).rows[0];
    return row ?? reply.code(404).send({ error: 'invitation_invalid' });
  });

  app.post('/invitations/by-token/:token/accept', { preHandler: optionalAuth }, async (req) => {
    const { token } = z.object({ token: z.string().min(20).max(100) }).parse(req.params);
    const body = z.object({ name: z.string().trim().max(200).optional(), password: PASSWORD.optional() })
      .strict().parse(req.body ?? {});
    const hash = body.password ? await hashPassword(body.password) : null;
    const uid = (await pool.query<{ id: string }>('SELECT app.accept_invitation($1, $2, $3, $4) AS id',
      [sha256(token), body.name ?? null, hash, req.userId ?? null])).rows[0].id;
    // Conta nova criada pelo convite: abre sessão para ela, mesmo que outra
    // pessoa estivesse logada neste navegador.
    return { token: uid === req.userId ? undefined : await startSession(uid) };
  });

  // ---------------------------------------------------------------- gestão (admin da consultoria)
  app.get('/members', tenantRoute('members:manage'), async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT u.id, u.name, u.email, m.role, m.status,
                coalesce((SELECT array_agg(s.company_id) FROM user_company_scopes s
                          WHERE s.tenant_id = m.tenant_id AND s.user_id = m.user_id), '{}') AS company_ids
         FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = app.current_tenant_id() ORDER BY u.name`)).rows,
    })));

  app.post('/members/:userId/revoke', tenantRoute('members:manage'), async (req, reply) => {
    const { userId } = z.object({ userId: zUuid }).parse(req.params);
    if (userId === req.userId) return reply.code(422).send({ error: 'cannot_revoke_self' });
    const n = await tx(req, async (t) => {
      const r = await t.query(
        `UPDATE memberships SET status = 'revoked' WHERE tenant_id = app.current_tenant_id() AND user_id = $1`, [userId]);
      if (r.rowCount) await audit(t, req, 'membership.revoke', 'user', userId);
      return r.rowCount;
    });
    return n ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.put('/members/:userId/scopes', tenantRoute('members:manage'), async (req, reply) => {
    const { userId } = z.object({ userId: zUuid }).parse(req.params);
    const { companyIds } = z.object({ companyIds: z.array(zUuid).max(500) }).strict().parse(req.body);
    const done = await tx(req, async (t) => {
      const m = (await t.query(
        'SELECT role FROM memberships WHERE tenant_id = app.current_tenant_id() AND user_id = $1', [userId])).rows[0];
      if (!m) return false;
      await t.query('DELETE FROM user_company_scopes WHERE tenant_id = app.current_tenant_id() AND user_id = $1', [userId]);
      // FK composta garante que cada empresa é do mesmo tenant
      await t.query(
        `INSERT INTO user_company_scopes (tenant_id, user_id, company_id)
         SELECT app.current_tenant_id(), $1, unnest($2::uuid[])`, [userId, companyIds]);
      await audit(t, req, 'membership.scopes', 'user', userId);
      return true;
    });
    return done ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.get('/invitations', tenantRoute('members:manage'), async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT id, email, role, company_ids, created_at, expires_at, accepted_at, revoked_at
         FROM invitations WHERE tenant_id = app.current_tenant_id() ORDER BY created_at DESC LIMIT 100`)).rows,
    })));

  app.post('/invitations', tenantRoute('members:manage'), async (req, reply) => {
    const body = z.object({
      email: z.string().email().max(200).transform((s) => s.toLowerCase()),
      role: ROLE,
      companyIds: z.array(zUuid).max(500).default([]),
    }).strict().parse(req.body);
    if (body.role.startsWith('client') && body.companyIds.length === 0)
      return reply.code(422).send({ error: 'company_scope_required' });
    const token = randomToken();
    const row = await tx(req, async (t) => {
      const r = await t.query(
        `INSERT INTO invitations (tenant_id, email, role, company_ids, token_hash, invited_by, expires_at)
         VALUES (app.current_tenant_id(), $1, $2, $3, $4, app.current_user_id(), now() + make_interval(days => $5))
         RETURNING id, email, role, expires_at`,
        [body.email, body.role, body.role.startsWith('client') ? body.companyIds : [], sha256(token), INVITE_TTL_DAYS]);
      await audit(t, req, 'invitation.create', 'invitation', r.rows[0].id);
      return r.rows[0];
    });
    // Sem provedor de e-mail configurado: o link é devolvido UMA vez para o admin enviar.
    return reply.code(201).send({ ...row, token, acceptPath: `/convite/${token}` });
  });

  app.post('/invitations/:id/revoke', tenantRoute('members:manage'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const n = await tx(req, async (t) => {
      const r = await t.query(
        `UPDATE invitations SET revoked_at = now()
         WHERE tenant_id = app.current_tenant_id() AND id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`, [id]);
      if (r.rowCount) await audit(t, req, 'invitation.revoke', 'invitation', id);
      return r.rowCount;
    });
    return n ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.get('/usage', tenantRoute('usage:read'), async (req) =>
    tx(req, async (t) => (await t.query('SELECT * FROM app.tenant_usage()')).rows[0] ?? {}));
}
