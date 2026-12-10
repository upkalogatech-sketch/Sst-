// Cadastros base: empresas clientes e trabalhadores.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { paging, zUuid, type Ctx } from '../context.js';

export function coreRoutes(app: FastifyInstance, { tenantRoute, tx, audit }: Ctx) {
  app.get('/companies', tenantRoute('companies:read'), async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT c.id, c.name, c.cnpj, c.status,
                (SELECT count(*)::int FROM workers w WHERE w.company_id = c.id AND w.status = 'active') AS workers
         FROM client_companies c ORDER BY c.name`)).rows,
    })));

  app.get('/companies/:id', tenantRoute('companies:read'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const row = await tx(req, async (t) =>
      (await t.query('SELECT id, name, cnpj, status FROM client_companies WHERE id = $1', [id])).rows[0]);
    // RLS esconde registros de outro tenant/cliente → 404 (não revela existência)
    return row ?? reply.code(404).send({ error: 'not_found' });
  });

  app.post('/companies', tenantRoute('companies:write'), async (req, reply) => {
    const body = z.object({
      name: z.string().trim().min(2).max(200),
      cnpj: z.string().regex(/^\d{14}$/).optional(),
    }).strict().parse(req.body); // .strict(): tenant_id vindo do cliente é rejeitado
    const row = await tx(req, async (t) => {
      const r = await t.query(
        `INSERT INTO client_companies (tenant_id, name, cnpj) VALUES (app.current_tenant_id(), $1, $2)
         RETURNING id, name, cnpj, status`, [body.name, body.cnpj ?? null]);
      await audit(t, req, 'company.create', 'client_company', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(row);
  });

  app.get('/workers', tenantRoute('workers:read'), async (req) => {
    const { page, pageSize } = paging(req.query);
    const { companyId, q } = z.object({ companyId: zUuid.optional(), q: z.string().max(100).optional() })
      .parse(req.query);
    return tx(req, async (t) => {
      const args: unknown[] = [companyId ?? null, q ? `%${q}%` : null];
      const where = `WHERE ($1::uuid IS NULL OR w.company_id = $1) AND ($2::text IS NULL OR w.name ILIKE $2)`;
      const total = (await t.query(`SELECT count(*)::int AS n FROM workers w ${where}`, args)).rows[0].n;
      const r = await t.query(
        `SELECT w.id, w.name, w.job_title, w.status, w.company_id, c.name AS company
         FROM workers w JOIN client_companies c ON c.id = w.company_id ${where}
         ORDER BY w.name LIMIT $3 OFFSET $4`, [...args, pageSize, (page - 1) * pageSize]);
      return { items: r.rows, total, page, pageSize };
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
}
