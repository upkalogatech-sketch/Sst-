// EPI: catálogo com CA, estoque por empresa, entregas e devoluções.
// Movimentação de estoque é feita só pelas funções app.ppe_* (transacionais).
// Entregar EPI NÃO dispara evento S-2240.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sha256 } from '../auth.js';
import { paging, zUuid, type Ctx } from '../context.js';

export function ppeRoutes(app: FastifyInstance, { tenantRoute, tx, audit }: Ctx) {
  app.get('/ppe/items', tenantRoute('ppe:read'), async (req) =>
    tx(req, async (t) => ({
      items: (await t.query(
        `SELECT id, name, ca_number, ca_valid_until, unit, active,
                ca_valid_until < current_date AS ca_expired
         FROM ppe_items ORDER BY name`)).rows,
    })));

  app.post('/ppe/items', tenantRoute('ppe:catalog'), async (req, reply) => {
    const b = z.object({
      name: z.string().trim().min(2).max(200),
      caNumber: z.string().regex(/^\d{1,7}$/, 'CA deve ter só números'),
      caValidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      unit: z.string().trim().max(10).default('un'),
    }).strict().parse(req.body);
    const row = await tx(req, async (t) => {
      const r = await t.query(
        `INSERT INTO ppe_items (tenant_id, name, ca_number, ca_valid_until, unit)
         VALUES (app.current_tenant_id(), $1, $2, $3, $4) RETURNING id, name, ca_number, ca_valid_until, unit`,
        [b.name, b.caNumber, b.caValidUntil, b.unit]);
      await audit(t, req, 'ppe_item.create', 'ppe_item', r.rows[0].id);
      return r.rows[0];
    });
    return reply.code(201).send(row);
  });

  app.get('/ppe/stock', tenantRoute('ppe:read'), async (req) => {
    const { companyId } = z.object({ companyId: zUuid.optional() }).parse(req.query);
    return tx(req, async (t) => ({
      items: (await t.query(
        `SELECT s.company_id, c.name AS company, s.item_id, i.name AS item, i.ca_number,
                i.ca_valid_until, i.ca_valid_until < current_date AS ca_expired, s.quantity
         FROM ppe_stock s JOIN ppe_items i ON i.id = s.item_id JOIN client_companies c ON c.id = s.company_id
         WHERE ($1::uuid IS NULL OR s.company_id = $1) ORDER BY c.name, i.name`, [companyId ?? null])).rows,
    }));
  });

  app.post('/ppe/stock/in', tenantRoute('ppe:operate'), async (req) => {
    const b = z.object({
      companyId: zUuid, itemId: zUuid,
      quantity: z.number().int().min(1).max(100000),
      note: z.string().trim().max(300).optional(),
    }).strict().parse(req.body);
    const q = await tx(req, async (t) =>
      (await t.query('SELECT app.ppe_stock_in($1, $2, $3, $4) AS q', [b.companyId, b.itemId, b.quantity, b.note ?? null])).rows[0].q);
    return { quantity: q };
  });

  app.get('/ppe/deliveries', tenantRoute('ppe:read'), async (req) => {
    const { page, pageSize } = paging(req.query);
    const f = z.object({ companyId: zUuid.optional(), workerId: zUuid.optional() }).parse(req.query);
    return tx(req, async (t) => {
      const args = [f.companyId ?? null, f.workerId ?? null];
      const where = `WHERE ($1::uuid IS NULL OR d.company_id = $1) AND ($2::uuid IS NULL OR d.worker_id = $2)`;
      const total = (await t.query(`SELECT count(*)::int AS n FROM ppe_deliveries d ${where}`, args)).rows[0].n;
      const items = (await t.query(
        `SELECT d.id, d.delivered_at, d.quantity, d.returned_qty, d.returned_at, d.ca_number, d.ca_valid_until,
                d.evidence_type, d.evidence_sha256 IS NOT NULL AS has_evidence,
                w.name AS worker, i.name AS item, c.name AS company, u.name AS delivered_by
         FROM ppe_deliveries d
         JOIN workers w ON w.id = d.worker_id JOIN ppe_items i ON i.id = d.item_id
         JOIN client_companies c ON c.id = d.company_id
         LEFT JOIN users u ON u.id = d.delivered_by
         ${where} ORDER BY d.delivered_at DESC LIMIT $3 OFFSET $4`,
        [...args, pageSize, (page - 1) * pageSize])).rows;
      return { items, total, page, pageSize };
    });
  });

  app.post('/ppe/deliveries', tenantRoute('ppe:operate'), async (req, reply) => {
    const b = z.object({
      workerId: zUuid, itemId: zUuid,
      quantity: z.number().int().min(1).max(1000),
      evidenceType: z.enum(['assinatura_digital', 'assinatura_fisica', 'termo_aceite']),
      // Ex.: assinatura desenhada (data URL). Guardamos só o hash; o arquivo
      // em si vai para storage isolado por tenant numa etapa futura.
      evidence: z.string().max(400_000).optional(),
    }).strict().parse(req.body);
    if (b.evidenceType === 'assinatura_digital' && !b.evidence)
      return reply.code(422).send({ error: 'evidence_required' });
    const id = await tx(req, async (t) =>
      (await t.query('SELECT app.ppe_deliver($1, $2, $3, $4, $5) AS id',
        [b.workerId, b.itemId, b.quantity, b.evidenceType, b.evidence ? sha256(b.evidence) : null])).rows[0].id);
    return reply.code(201).send({ id });
  });

  app.post('/ppe/deliveries/:id/return', tenantRoute('ppe:operate'), async (req) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const b = z.object({ quantity: z.number().int().min(1).max(1000), restock: z.boolean() }).strict().parse(req.body);
    await tx(req, (t) => t.query('SELECT app.ppe_return($1, $2, $3)', [id, b.quantity, b.restock]));
    return { ok: true };
  });
}
