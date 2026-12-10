// PGR (NR-1): inventário de riscos por empresa cliente, incluindo fatores
// psicossociais, matriz probabilidade x severidade e plano de ação.
// Regras de ciclo de vida (rascunho único, publicação imutável, versões)
// ficam no banco (migração 005); aqui só validamos entrada e repassamos.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { zUuid, type Ctx } from '../context.js';

const CATEGORY = z.enum(['fisico', 'quimico', 'biologico', 'ergonomico', 'acidente', 'psicossocial']);
const CONTROL = z.enum(['eliminacao', 'substituicao', 'engenharia', 'administrativa', 'epi']);
const ACTION_STATUS = z.enum(['planejada', 'em_andamento', 'concluida', 'cancelada']);
const text = (max: number) => z.string().trim().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const level = z.number().int().min(1).max(5);

const hazardBody = z.object({
  sector: text(120).min(1),
  activity: text(200).nullish(),
  category: CATEGORY,
  hazard: text(300).min(2),
  source: text(300).nullish(),
  possibleDamage: text(500).min(2),
  exposedCount: z.number().int().min(0).max(1_000_000).nullish(),
  existingControls: text(1000).nullish(),
  assessmentMethod: text(300).nullish(),
  probability: level,
  severity: level,
}).strict();

const actionBody = z.object({
  measure: text(500).min(2),
  controlType: CONTROL,
  responsible: text(200).nullish(),
  dueDate: date.nullish(),
}).strict();

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'pgr_not_found' });

export function pgrRoutes(app: FastifyInstance, { tenantRoute, tx, audit }: Ctx) {
  app.get('/pgr', tenantRoute('pgr:read'), async (req) => {
    const { companyId } = z.object({ companyId: zUuid.optional() }).parse(req.query);
    return tx(req, async (t) => ({
      items: (await t.query(
        `SELECT d.id, d.company_id, c.name AS company, d.version, d.status, d.responsible,
                d.created_at, d.published_at,
                (SELECT count(*)::int FROM pgr_hazards h WHERE h.pgr_id = d.id) AS hazards,
                (SELECT count(*)::int FROM pgr_hazards h WHERE h.pgr_id = d.id AND h.risk_level IN ('alto','critico')) AS high_risks,
                (SELECT count(*)::int FROM pgr_hazards h WHERE h.pgr_id = d.id AND h.category = 'psicossocial') AS psychosocial,
                (SELECT count(*)::int FROM pgr_actions a JOIN pgr_hazards h ON h.id = a.hazard_id
                  WHERE h.pgr_id = d.id AND a.status IN ('planejada','em_andamento')) AS open_actions,
                (SELECT count(*)::int FROM pgr_actions a JOIN pgr_hazards h ON h.id = a.hazard_id
                  WHERE h.pgr_id = d.id AND a.status IN ('planejada','em_andamento') AND a.due_date < current_date) AS overdue_actions
         FROM pgr_documents d JOIN client_companies c ON c.id = d.company_id
         WHERE ($1::uuid IS NULL OR d.company_id = $1)
         ORDER BY c.name, d.version DESC`, [companyId ?? null])).rows,
    }));
  });

  app.post('/pgr', tenantRoute('pgr:write'), async (req, reply) => {
    const { companyId } = z.object({ companyId: zUuid }).strict().parse(req.body);
    const id = await tx(req, async (t) =>
      (await t.query('SELECT app.pgr_new_version($1) AS id', [companyId])).rows[0].id);
    return reply.code(201).send({ id });
  });

  app.get('/pgr/:id', tenantRoute('pgr:read'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const out = await tx(req, async (t) => {
      const doc = (await t.query(
        `SELECT d.id, d.company_id, c.name AS company, c.cnpj, d.version, d.status, d.responsible, d.scope_note,
                d.created_at, d.published_at, u.name AS published_by
         FROM pgr_documents d JOIN client_companies c ON c.id = d.company_id
         LEFT JOIN users u ON u.id = d.published_by WHERE d.id = $1`, [id])).rows[0];
      if (!doc) return null;
      const hazards = (await t.query(
        `SELECT id, sector, activity, category, hazard, source, possible_damage, exposed_count,
                existing_controls, assessment_method, probability, severity, risk_score, risk_level
         FROM pgr_hazards WHERE pgr_id = $1 ORDER BY risk_score DESC, sector, hazard`, [id])).rows;
      const actions = (await t.query(
        `SELECT a.id, a.hazard_id, a.measure, a.control_type, a.responsible, a.due_date, a.status, a.completed_at,
                a.status IN ('planejada','em_andamento') AND a.due_date < current_date AS overdue
         FROM pgr_actions a JOIN pgr_hazards h ON h.id = a.hazard_id
         WHERE h.pgr_id = $1 ORDER BY a.due_date NULLS LAST, a.created_at`, [id])).rows;
      return { ...doc, hazards, actions };
    });
    return out ?? notFound(reply);
  });

  app.patch('/pgr/:id', tenantRoute('pgr:write'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const b = z.object({ responsible: text(200).nullish(), scopeNote: text(4000).nullish() }).strict().parse(req.body);
    const n = await tx(req, async (t) => (await t.query(
      `UPDATE pgr_documents SET responsible = coalesce($2, responsible), scope_note = coalesce($3, scope_note)
       WHERE id = $1`, [id, b.responsible ?? null, b.scopeNote ?? null])).rowCount);
    return n ? { ok: true } : notFound(reply);
  });

  app.delete('/pgr/:id', tenantRoute('pgr:write'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const n = await tx(req, async (t) => {
      const r = await t.query('DELETE FROM pgr_documents WHERE id = $1', [id]);
      if (r.rowCount) await audit(t, req, 'pgr.discard_draft', 'pgr_document', id);
      return r.rowCount;
    });
    return n ? { ok: true } : notFound(reply);
  });

  app.post('/pgr/:id/publish', tenantRoute('pgr:write'), async (req) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    await tx(req, (t) => t.query('SELECT app.pgr_publish($1)', [id]));
    return { ok: true };
  });

  // ------------------------------------------------------------ inventário
  app.post('/pgr/:id/hazards', tenantRoute('pgr:write'), async (req, reply) => {
    const { id } = z.object({ id: zUuid }).parse(req.params);
    const b = hazardBody.parse(req.body);
    const row = await tx(req, async (t) => {
      if (!(await t.query('SELECT 1 FROM pgr_documents WHERE id = $1', [id])).rowCount) return null;
      return (await t.query(
        `INSERT INTO pgr_hazards (tenant_id, pgr_id, sector, activity, category, hazard, source, possible_damage,
                                  exposed_count, existing_controls, assessment_method, probability, severity)
         VALUES (app.current_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, risk_score, risk_level`,
        [id, b.sector, b.activity ?? null, b.category, b.hazard, b.source ?? null, b.possibleDamage,
         b.exposedCount ?? null, b.existingControls ?? null, b.assessmentMethod ?? null, b.probability, b.severity])).rows[0];
    });
    return row ? reply.code(201).send(row) : notFound(reply);
  });

  app.put('/pgr/hazards/:hid', tenantRoute('pgr:write'), async (req, reply) => {
    const { hid } = z.object({ hid: zUuid }).parse(req.params);
    const b = hazardBody.parse(req.body);
    const row = await tx(req, async (t) => (await t.query(
      `UPDATE pgr_hazards SET sector = $2, activity = $3, category = $4, hazard = $5, source = $6,
              possible_damage = $7, exposed_count = $8, existing_controls = $9, assessment_method = $10,
              probability = $11, severity = $12
       WHERE id = $1 RETURNING id, risk_score, risk_level`,
      [hid, b.sector, b.activity ?? null, b.category, b.hazard, b.source ?? null, b.possibleDamage,
       b.exposedCount ?? null, b.existingControls ?? null, b.assessmentMethod ?? null, b.probability, b.severity])).rows[0]);
    return row ?? notFound(reply);
  });

  app.delete('/pgr/hazards/:hid', tenantRoute('pgr:write'), async (req, reply) => {
    const { hid } = z.object({ hid: zUuid }).parse(req.params);
    const n = await tx(req, async (t) => (await t.query('DELETE FROM pgr_hazards WHERE id = $1', [hid])).rowCount);
    return n ? { ok: true } : notFound(reply);
  });

  // ------------------------------------------------------------ plano de ação
  app.post('/pgr/hazards/:hid/actions', tenantRoute('pgr:write'), async (req, reply) => {
    const { hid } = z.object({ hid: zUuid }).parse(req.params);
    const b = actionBody.parse(req.body);
    const row = await tx(req, async (t) => {
      if (!(await t.query('SELECT 1 FROM pgr_hazards WHERE id = $1', [hid])).rowCount) return null;
      return (await t.query(
        `INSERT INTO pgr_actions (tenant_id, hazard_id, measure, control_type, responsible, due_date)
         VALUES (app.current_tenant_id(), $1, $2, $3, $4, $5) RETURNING id`,
        [hid, b.measure, b.controlType, b.responsible ?? null, b.dueDate ?? null])).rows[0];
    });
    return row ? reply.code(201).send(row) : notFound(reply);
  });

  // Conteúdo da ação só muda no rascunho; status/conclusão também na versão publicada.
  app.patch('/pgr/actions/:aid', tenantRoute('pgr:write'), async (req, reply) => {
    const { aid } = z.object({ aid: zUuid }).parse(req.params);
    const b = actionBody.partial().extend({ status: ACTION_STATUS.optional(), completedAt: date.nullish() })
      .strict().parse(req.body);
    const row = await tx(req, async (t) => {
      const cur = (await t.query('SELECT * FROM pgr_actions WHERE id = $1', [aid])).rows[0];
      if (!cur) return null;
      const status = b.status ?? cur.status;
      const completedAt = status === 'concluida'
        ? (b.completedAt ?? cur.completed_at ?? new Date().toISOString().slice(0, 10)) : null;
      await t.query(
        `UPDATE pgr_actions SET measure = $2, control_type = $3, responsible = $4, due_date = $5,
                status = $6, completed_at = $7 WHERE id = $1`,
        [aid, b.measure ?? cur.measure, b.controlType ?? cur.control_type,
         b.responsible === undefined ? cur.responsible : b.responsible,
         b.dueDate === undefined ? cur.due_date : b.dueDate, status, completedAt]);
      if (b.status && b.status !== cur.status) await audit(t, req, `pgr.action_${b.status}`, 'pgr_action', aid);
      return { ok: true };
    });
    return row ?? notFound(reply);
  });

  app.delete('/pgr/actions/:aid', tenantRoute('pgr:write'), async (req, reply) => {
    const { aid } = z.object({ aid: zUuid }).parse(req.params);
    const n = await tx(req, async (t) => (await t.query('DELETE FROM pgr_actions WHERE id = $1', [aid])).rowCount);
    return n ? { ok: true } : notFound(reply);
  });
}
