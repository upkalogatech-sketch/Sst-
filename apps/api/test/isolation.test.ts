// Isolamento entre consultorias e entre empresas clientes.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALFA, BETA, CONSTRUTORA, EMAIL, LOGISTICA_BETA, METALURGICA, app, call, pool } from './helpers.js';

before(() => app.ready());
after(async () => { await app.close(); await pool.end(); });

describe('autenticação', () => {
  it('sem token → 401', async () => assert.equal((await call(null, 'GET', '/companies', ALFA)).statusCode, 401));
  it('token adulterado → 401', async () => {
    const r = await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer 00000000-0000-0000-0000-000000000000.9999999999.xxx' } });
    assert.equal(r.statusCode, 401);
  });
  it('login com senha correta e errada', async () => {
    const ok = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: EMAIL.ana, password: 'demo-senha-123' } });
    assert.equal(ok.statusCode, 200);
    const bad = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: EMAIL.ana, password: 'errada-errada' } });
    assert.equal(bad.statusCode, 401);
    const none = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'naoexiste@x.test', password: 'qualquer-coisa' } });
    assert.equal(none.statusCode, 401, 'mesma resposta para e-mail inexistente');
  });
  it('logout revoga a sessão imediatamente', async () => {
    const t = (await app.inject({ method: 'POST', url: '/auth/login', payload: { email: EMAIL.bruno, password: 'demo-senha-123' } })).json().token;
    const h = { authorization: `Bearer ${t}` };
    assert.equal((await app.inject({ method: 'GET', url: '/me', headers: h })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/auth/logout', headers: h })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/me', headers: h })).statusCode, 401);
  });
  it('bloqueia após muitas tentativas de senha', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++)
      last = (await app.inject({ method: 'POST', url: '/auth/login', payload: { email: EMAIL.carla, password: 'errada-' + i } })).statusCode;
    assert.equal(last, 429);
  });
});

describe('isolamento entre tenants', () => {
  it('admin Alfa vê só empresas da Alfa', async () => {
    const ids = (await call(EMAIL.ana, 'GET', '/companies', ALFA)).json().items.map((c: { id: string }) => c.id);
    assert.ok(ids.includes(METALURGICA) && ids.includes(CONSTRUTORA));
    assert.ok(!ids.includes(LOGISTICA_BETA));
  });
  it('manipular X-Tenant-Id para outro tenant → 403', async () =>
    assert.equal((await call(EMAIL.ana, 'GET', '/companies', BETA)).statusCode, 403));
  it('tenant inexistente → 403', async () =>
    assert.equal((await call(EMAIL.ana, 'GET', '/companies', '99999999-9999-9999-9999-999999999999')).statusCode, 403));
  it('acesso direto por ID de outro tenant → 404', async () =>
    assert.equal((await call(EMAIL.ana, 'GET', `/companies/${LOGISTICA_BETA}`, ALFA)).statusCode, 404));
  it('filtro por empresa de outro tenant não retorna trabalhadores', async () =>
    assert.equal((await call(EMAIL.ana, 'GET', `/workers?companyId=${LOGISTICA_BETA}`, ALFA)).json().total, 0));
  it('criar trabalhador em empresa de outro tenant é bloqueado', async () => {
    const r = await call(EMAIL.ana, 'POST', '/workers', ALFA, { companyId: LOGISTICA_BETA, name: 'Invasor Teste' });
    assert.ok([403, 422].includes(r.statusCode), `status ${r.statusCode}`);
  });
  it('tenant_id no corpo é rejeitado', async () =>
    assert.equal((await call(EMAIL.ana, 'POST', '/companies', ALFA, { name: 'X Teste', tenant_id: BETA })).statusCode, 400));
});

describe('escopo de empresa cliente', () => {
  it('cliente vê só a empresa autorizada', async () =>
    assert.deepEqual((await call(EMAIL.carla, 'GET', '/companies', ALFA)).json().items.map((c: { id: string }) => c.id), [METALURGICA]));
  it('cliente não lê outra empresa do mesmo tenant por ID', async () =>
    assert.equal((await call(EMAIL.carla, 'GET', `/companies/${CONSTRUTORA}`, ALFA)).statusCode, 404));
  it('cliente não vê trabalhadores de outra empresa', async () => {
    const r = (await call(EMAIL.carla, 'GET', '/workers?pageSize=100', ALFA)).json();
    assert.ok(r.items.every((w: { company_id: string }) => w.company_id === METALURGICA));
  });
  it('cliente não cria empresas nem gerencia membros', async () => {
    assert.equal((await call(EMAIL.carla, 'POST', '/companies', ALFA, { name: 'Nova Teste' })).statusCode, 403);
    assert.equal((await call(EMAIL.carla, 'GET', '/members', ALFA)).statusCode, 403);
  });
});

describe('superadmin', () => {
  it('não tem acesso padrão a dados de tenant', async () => {
    assert.equal((await call(EMAIL.root, 'GET', '/companies', ALFA)).statusCode, 403);
    assert.equal((await call(EMAIL.root, 'GET', '/ppe/deliveries', ALFA)).statusCode, 403);
  });
  it('não-superadmin não acessa rotas da plataforma', async () => {
    assert.equal((await call(EMAIL.ana, 'GET', '/platform/tenants')).statusCode, 403);
    assert.equal((await call(EMAIL.carla, 'GET', '/platform/plans')).statusCode, 403);
  });
});
