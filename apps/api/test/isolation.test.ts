// Testes de isolamento contra PostgreSQL real com o seed fictício (db/seed.dev.sql).
// Requer: npm run db:up && npm run db:seed. Usa TEST_DATABASE_URL (usuário prospecta_app).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { issueToken } from '../src/auth.js';
import { createPool } from '../src/db.js';

const SECRET = 'test-secret-0123456789abcdef0123456789';
const url = process.env.TEST_DATABASE_URL ?? 'postgres://prospecta_app:dev-app@localhost:5432/prospecta';
const pool = createPool(url);
const app = buildApp({ pool, sessionSecret: SECRET, enableDevLogin: true });

const ALFA = '11111111-1111-1111-1111-111111111111';
const BETA = '22222222-2222-2222-2222-222222222222';
const ANA = 'aaaaaaaa-0000-0000-0000-000000000001';   // admin Alfa
const CARLA = 'aaaaaaaa-0000-0000-0000-000000000003'; // cliente Metalúrgica (Alfa)
const ROOT = 'aaaaaaaa-0000-0000-0000-000000000000';  // superadmin
const METALURGICA = 'c0000000-0000-0000-0000-000000000001';
const CONSTRUTORA = 'c0000000-0000-0000-0000-000000000002';
const LOGISTICA_BETA = 'c0000000-0000-0000-0000-000000000003';

const call = (user: string | null, method: 'GET' | 'POST', url: string, tenant?: string, payload?: object) =>
  app.inject({
    method, url, payload,
    headers: {
      ...(user ? { authorization: `Bearer ${issueToken(user, SECRET)}` } : {}),
      ...(tenant ? { 'x-tenant-id': tenant } : {}),
    },
  });

before(async () => { await app.ready(); });
after(async () => {
  // os testes só tentam escritas que devem ser bloqueadas; nada é gravado
  await app.close(); await pool.end();
});

describe('autenticação', () => {
  it('sem token → 401', async () => assert.equal((await call(null, 'GET', '/companies', ALFA)).statusCode, 401));
  it('token adulterado → 401', async () => {
    const t = issueToken(ANA, SECRET).replace(ANA, CARLA);
    const r = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${t}` } });
    assert.equal(r.statusCode, 401);
  });
  it('dev-login com usuário fictício', async () => {
    const r = await app.inject({ method: 'POST', url: '/auth/dev-login', payload: { email: 'ana@alfa.test' } });
    assert.equal(r.statusCode, 200);
    assert.ok(r.json().token);
  });
});

describe('isolamento entre tenants', () => {
  it('admin Alfa vê só empresas da Alfa', async () => {
    const r = await call(ANA, 'GET', '/companies', ALFA);
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json().items.map((c: { id: string }) => c.id).sort(), [METALURGICA, CONSTRUTORA].sort());
  });
  it('manipular X-Tenant-Id para outro tenant → 403', async () =>
    assert.equal((await call(ANA, 'GET', '/companies', BETA)).statusCode, 403));
  it('tenant inexistente → 403 (mesma resposta, não revela existência)', async () =>
    assert.equal((await call(ANA, 'GET', '/companies', '99999999-9999-9999-9999-999999999999')).statusCode, 403));
  it('acesso direto por ID de empresa de outro tenant → 404', async () =>
    assert.equal((await call(ANA, 'GET', `/companies/${LOGISTICA_BETA}`, ALFA)).statusCode, 404));
  it('filtro por empresa de outro tenant não retorna trabalhadores', async () => {
    const r = await call(ANA, 'GET', `/workers?companyId=${LOGISTICA_BETA}`, ALFA);
    assert.equal(r.json().total, 0);
  });
  it('criar trabalhador em empresa de outro tenant é bloqueado', async () => {
    const r = await call(ANA, 'POST', '/workers', ALFA, { companyId: LOGISTICA_BETA, name: 'Invasor Teste' });
    assert.ok([403, 422].includes(r.statusCode), `status ${r.statusCode}`);
  });
  it('tenant_id no corpo é rejeitado', async () => {
    const r = await call(ANA, 'POST', '/companies', ALFA, { name: 'X Teste', tenant_id: BETA });
    assert.equal(r.statusCode, 400);
  });
});

describe('escopo de empresa cliente', () => {
  it('cliente vê só a empresa autorizada', async () => {
    const r = await call(CARLA, 'GET', '/companies', ALFA);
    assert.deepEqual(r.json().items.map((c: { id: string }) => c.id), [METALURGICA]);
  });
  it('cliente não lê outra empresa do mesmo tenant por ID', async () =>
    assert.equal((await call(CARLA, 'GET', `/companies/${CONSTRUTORA}`, ALFA)).statusCode, 404));
  it('cliente não vê trabalhadores de outra empresa do tenant', async () => {
    const r = await call(CARLA, 'GET', '/workers?pageSize=100', ALFA);
    assert.ok(r.json().items.every((w: { company: string }) => w.company === 'Metalúrgica Horizonte'));
    assert.equal(r.json().total, 12);
  });
  it('cliente não cria empresas', async () =>
    assert.equal((await call(CARLA, 'POST', '/companies', ALFA, { name: 'Nova Teste' })).statusCode, 403));
  it('cliente não lista membros', async () =>
    assert.equal((await call(CARLA, 'GET', '/members', ALFA)).statusCode, 403));
});

describe('superadmin', () => {
  it('não tem acesso padrão a dados de tenant', async () =>
    assert.equal((await call(ROOT, 'GET', '/companies', ALFA)).statusCode, 403));
});
