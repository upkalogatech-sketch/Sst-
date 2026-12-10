import Fastify from 'fastify';
import { z } from 'zod';
import { makeContext, type Config } from './context.js';
import { accessRoutes } from './routes/access.js';
import { coreRoutes } from './routes/core.js';
import { platformRoutes } from './routes/platform.js';
import { pgrRoutes } from './routes/pgr.js';
import { ppeRoutes } from './routes/ppe.js';

export type { Config } from './context.js';
export { PERMISSIONS } from './context.js';

// Erros de negócio lançados pelo banco (RAISE EXCEPTION '<código>').
const BUSINESS: Record<string, number> = {
  plan_limit_reached: 409, subscription_suspended: 409, no_subscription: 409,
  insufficient_stock: 409, ca_expired: 409, worker_inactive: 409,
  invalid_quantity: 422, name_and_password_required: 422, company_not_in_tenant: 422,
  invitation_invalid: 404, worker_not_found: 404, item_not_found: 404, delivery_not_found: 404,
  login_required: 401, forbidden: 403,
  pgr_locked: 409, pgr_draft_exists: 409, pgr_not_found: 404,
  pgr_responsible_required: 422, pgr_empty: 422, pgr_action_required: 422,
};

export function buildApp(cfg: Config) {
  const app = Fastify({ logger: false, bodyLimit: 512 * 1024 });
  const ctx = makeContext(cfg);

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid_input', issues: err.issues });
    if (BUSINESS[err.message]) return reply.code(BUSINESS[err.message]).send({ error: err.message });
    if (err.code === '42501') return reply.code(403).send({ error: 'forbidden' }); // RLS
    if (err.code === '23505') return reply.code(409).send({ error: 'conflict' });
    if (err.code === '23503') return reply.code(422).send({ error: 'invalid_reference' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    console.error(err);
    return reply.code(500).send({ error: 'internal_error' }); // nunca expõe detalhes internos
  });

  app.get('/health', async () => ({ ok: true }));
  accessRoutes(app, ctx);
  coreRoutes(app, ctx);
  ppeRoutes(app, ctx);
  platformRoutes(app, ctx);
  pgrRoutes(app, ctx);
  return app;
}
