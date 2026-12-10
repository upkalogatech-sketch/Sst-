import pg from 'pg';

export type Ctx = { userId: string; tenantId?: string };
export type Tx = pg.PoolClient;

export function createPool(url: string) {
  return new pg.Pool({ connectionString: url, max: 10 });
}

/**
 * Executa `fn` numa transação com o contexto de segurança definido via
 * set_config(..., true) — vale só para esta transação, então uma conexão
 * devolvida ao pool nunca carrega o contexto de outra requisição.
 */
export async function withCtx<T>(pool: pg.Pool, ctx: Ctx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true)`,
      [ctx.userId, ctx.tenantId ?? ''],
    );
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
