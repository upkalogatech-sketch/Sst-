// Superadmin: onboarding, planos, limites (inclusive sob concorrência) e suspensão.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EMAIL, app, call, pool, uniq } from './helpers.js';

before(() => app.ready());
after(async () => { await app.close(); await pool.end(); });

async function onboard(limits: { maxCompanies: number | null; maxWorkers: number | null; maxUsers: number | null }) {
  const plan = (await call(EMAIL.root, 'POST', '/platform/plans', undefined,
    { code: uniq('p'), name: 'Plano Teste', ...limits, modules: ['epi'] })).json();
  const slug = uniq('t');
  const tn = await call(EMAIL.root, 'POST', '/platform/tenants', undefined,
    { name: 'Consultoria Teste', slug, planId: plan.id, adminEmail: `${slug}@consultoria.test` });
  assert.equal(tn.statusCode, 201);
  const token = tn.json().adminInvitePath.split('/').pop();
  const acc = await app.inject({ method: 'POST', url: `/invitations/by-token/${token}/accept`,
    payload: { name: 'Admin Teste', password: 'senha-forte-123' } });
  assert.equal(acc.statusCode, 200);
  const auth = acc.json().token as string;
  const id = tn.json().id as string;
  const as = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}`, 'x-tenant-id': id } });
  return { id, as, plan };
}

describe('onboarding de consultoria', () => {
  it('superadmin cria consultoria; admin convidado entra e vê carteira vazia', async () => {
    const t = await onboard({ maxCompanies: 3, maxWorkers: null, maxUsers: null });
    const r = await t.as('GET', '/companies');
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json().items, []);
    const usage = (await t.as('GET', '/usage')).json();
    assert.equal(usage.max_companies, 3);
    const list = (await call(EMAIL.root, 'GET', '/platform/tenants')).json().items;
    assert.ok(list.some((x: { id: string }) => x.id === t.id));
  });

  it('superadmin continua sem ler dados da nova consultoria', async () => {
    const t = await onboard({ maxCompanies: null, maxWorkers: null, maxUsers: null });
    await t.as('POST', '/companies', { name: 'Empresa Sigilosa' });
    assert.equal((await call(EMAIL.root, 'GET', '/companies', t.id)).statusCode, 403);
  });
});

describe('limites do plano', () => {
  it('bloqueia acima do limite de empresas', async () => {
    const t = await onboard({ maxCompanies: 2, maxWorkers: null, maxUsers: null });
    assert.equal((await t.as('POST', '/companies', { name: 'A Teste' })).statusCode, 201);
    assert.equal((await t.as('POST', '/companies', { name: 'B Teste' })).statusCode, 201);
    const r = await t.as('POST', '/companies', { name: 'C Teste' });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error, 'plan_limit_reached');
  });

  it('limite vale sob concorrência', async () => {
    const t = await onboard({ maxCompanies: 3, maxWorkers: null, maxUsers: null });
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => t.as('POST', '/companies', { name: `Paralela ${i}` })));
    assert.equal(rs.filter((r) => r.statusCode === 201).length, 3);
    assert.equal((await t.as('GET', '/companies')).json().items.length, 3);
  });

  it('limite de trabalhadores', async () => {
    const t = await onboard({ maxCompanies: null, maxWorkers: 1, maxUsers: null });
    const c = (await t.as('POST', '/companies', { name: 'Empresa W' })).json().id;
    assert.equal((await t.as('POST', '/workers', { companyId: c, name: 'Um Teste' })).statusCode, 201);
    assert.equal((await t.as('POST', '/workers', { companyId: c, name: 'Dois Teste' })).statusCode, 409);
  });

  it('limite de usuários bloqueia o aceite de convite', async () => {
    const t = await onboard({ maxCompanies: null, maxWorkers: null, maxUsers: 1 });
    const inv = (await t.as('POST', '/invitations', { email: `${uniq('u')}@x.test`, role: 'tenant_professional' })).json();
    const r = await app.inject({ method: 'POST', url: `/invitations/by-token/${inv.token}/accept`,
      payload: { name: 'Excedente', password: 'senha-forte-123' } });
    assert.equal(r.statusCode, 409);
  });

  it('assinatura suspensa bloqueia novos cadastros mas mantém leitura', async () => {
    const t = await onboard({ maxCompanies: null, maxWorkers: null, maxUsers: null });
    await t.as('POST', '/companies', { name: 'Antes Teste' });
    assert.equal((await call(EMAIL.root, 'PATCH', `/platform/tenants/${t.id}`, undefined, { subscriptionStatus: 'suspended' })).statusCode, 200);
    assert.equal((await t.as('POST', '/companies', { name: 'Depois Teste' })).json().error, 'subscription_suspended');
    assert.equal((await t.as('GET', '/companies')).json().items.length, 1);
  });

  it('consultoria suspensa perde o acesso', async () => {
    const t = await onboard({ maxCompanies: null, maxWorkers: null, maxUsers: null });
    await call(EMAIL.root, 'PATCH', `/platform/tenants/${t.id}`, undefined, { status: 'suspended' });
    assert.equal((await t.as('GET', '/companies')).statusCode, 403);
  });
});

describe('auditoria da plataforma', () => {
  it('registra ações do superadmin', async () => {
    await onboard({ maxCompanies: null, maxWorkers: null, maxUsers: null });
    const a = (await call(EMAIL.root, 'GET', '/platform/audit')).json().items;
    assert.ok(a.some((x: { action: string }) => x.action === 'platform.tenant.create'));
  });
});
