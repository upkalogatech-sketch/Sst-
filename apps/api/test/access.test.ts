// Convites, revogação de acesso e escopos de empresa.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALFA, BETA, CONSTRUTORA, EMAIL, LOGISTICA_BETA, METALURGICA, app, call, pool, uniq } from './helpers.js';

before(() => app.ready());
after(async () => { await app.close(); await pool.end(); });

const accept = (token: string, payload: object, auth?: string) =>
  app.inject({ method: 'POST', url: `/invitations/by-token/${token}/accept`, payload,
    headers: auth ? { authorization: `Bearer ${auth}` } : {} });

describe('convites', () => {
  it('fluxo completo: convidar cliente → aceitar → ver só a empresa do escopo', async () => {
    const email = `${uniq('cli')}@cliente.test`;
    const inv = await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email, role: 'client_viewer', companyIds: [CONSTRUTORA] });
    assert.equal(inv.statusCode, 201);
    const { token } = inv.json();

    const prev = await app.inject({ method: 'GET', url: `/invitations/by-token/${token}` });
    assert.equal(prev.statusCode, 200);
    assert.ok(!JSON.stringify(prev.json()).includes(email), 'preview não expõe o e-mail completo');

    const acc = await accept(token, { name: 'Cliente Teste', password: 'senha-forte-123' });
    assert.equal(acc.statusCode, 200);
    const t = acc.json().token;
    const comps = await app.inject({ method: 'GET', url: '/companies', headers: { authorization: `Bearer ${t}`, 'x-tenant-id': ALFA } });
    assert.deepEqual(comps.json().items.map((c: { id: string }) => c.id), [CONSTRUTORA]);

    assert.equal((await accept(token, { name: 'De novo', password: 'senha-forte-123' })).statusCode, 404, 'convite é de uso único');
  });

  it('papel de cliente exige empresa no escopo', async () =>
    assert.equal((await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email: `${uniq('x')}@x.test`, role: 'client_admin' })).statusCode, 422));

  it('não convida com empresa de outro tenant no escopo', async () => {
    const r = await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email: `${uniq('x')}@x.test`, role: 'client_viewer', companyIds: [LOGISTICA_BETA] });
    assert.equal(r.statusCode, 422);
  });

  it('convite para usuário existente exige login dele (sem troca de senha)', async () => {
    const inv = await call(EMAIL.bruno, 'POST', '/invitations', BETA, { email: EMAIL.carla, role: 'client_viewer', companyIds: [LOGISTICA_BETA] });
    const { token } = inv.json();
    assert.equal((await accept(token, { name: 'Atacante', password: 'nova-senha-123' })).statusCode, 401);
    const asAna = (await app.inject({ method: 'POST', url: '/auth/dev-login', payload: { email: EMAIL.ana } })).json().token;
    assert.equal((await accept(token, {}, asAna)).statusCode, 401, 'outro usuário logado não pode aceitar');
    const asCarla = (await app.inject({ method: 'POST', url: '/auth/dev-login', payload: { email: EMAIL.carla } })).json().token;
    assert.equal((await accept(token, {}, asCarla)).statusCode, 200);
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${asCarla}` } });
    assert.ok(me.json().memberships.some((m: { tenant_id: string }) => m.tenant_id === BETA), 'carla agora tem 2 memberships');
    // e continua sem ver a Construtora na Alfa
    const alfa = await app.inject({ method: 'GET', url: '/companies', headers: { authorization: `Bearer ${asCarla}`, 'x-tenant-id': ALFA } });
    assert.deepEqual(alfa.json().items.map((c: { id: string }) => c.id), [METALURGICA]);
  });

  it('convite revogado não pode ser aceito', async () => {
    const inv = (await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email: `${uniq('r')}@x.test`, role: 'tenant_professional' })).json();
    assert.equal((await call(EMAIL.ana, 'POST', `/invitations/${inv.id}/revoke`, ALFA)).statusCode, 200);
    assert.equal((await accept(inv.token, { name: 'Fulano', password: 'senha-forte-123' })).statusCode, 404);
  });

  it('admin de outro tenant não revoga convite alheio', async () => {
    const inv = (await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email: `${uniq('r')}@x.test`, role: 'tenant_professional' })).json();
    assert.equal((await call(EMAIL.bruno, 'POST', `/invitations/${inv.id}/revoke`, BETA)).statusCode, 404);
  });
});

describe('revogação e escopos', () => {
  async function newMember(role: string, companyIds: string[] = []) {
    const email = `${uniq('m')}@x.test`;
    const { token } = (await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email, role, companyIds })).json();
    const t = (await accept(token, { name: 'Membro Teste', password: 'senha-forte-123' })).json().token;
    const me = (await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${t}` } })).json();
    return { token: t, id: me.user.id as string };
  }
  const get = (t: string, url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${t}`, 'x-tenant-id': ALFA } });

  it('revogar membership corta o acesso imediatamente', async () => {
    const m = await newMember('tenant_professional');
    assert.equal((await get(m.token, '/companies')).statusCode, 200);
    assert.equal((await call(EMAIL.ana, 'POST', `/members/${m.id}/revoke`, ALFA)).statusCode, 200);
    assert.equal((await get(m.token, '/companies')).statusCode, 403);
  });

  it('alterar escopo muda o que o cliente vê', async () => {
    const m = await newMember('client_viewer', [METALURGICA]);
    assert.equal((await get(m.token, '/companies')).json().items.length, 1);
    await call(EMAIL.ana, 'PUT', `/members/${m.id}/scopes`, ALFA, { companyIds: [METALURGICA, CONSTRUTORA] });
    assert.equal((await get(m.token, '/companies')).json().items.length, 2);
  });

  it('escopo com empresa de outro tenant é rejeitado', async () => {
    const m = await newMember('client_viewer', [METALURGICA]);
    const r = await call(EMAIL.ana, 'PUT', `/members/${m.id}/scopes`, ALFA, { companyIds: [LOGISTICA_BETA] });
    assert.equal(r.statusCode, 422);
  });

  it('admin não revoga a si mesmo', async () => {
    const me = (await call(EMAIL.ana, 'GET', '/me')).json();
    assert.equal((await call(EMAIL.ana, 'POST', `/members/${me.user.id}/revoke`, ALFA)).statusCode, 422);
  });
});

describe('aceite com outra sessão aberta', () => {
  it('conta nova recebe a própria sessão, não herda a de quem estava logado', async () => {
    const email = `${uniq('n')}@x.test`;
    const { token } = (await call(EMAIL.ana, 'POST', '/invitations', ALFA, { email, role: 'client_viewer', companyIds: [CONSTRUTORA] })).json();
    const asAna = (await app.inject({ method: 'POST', url: '/auth/dev-login', payload: { email: EMAIL.ana } })).json().token;
    const r = await accept(token, { name: 'Pessoa Nova', password: 'senha-forte-123' }, asAna);
    assert.equal(r.statusCode, 200);
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${r.json().token}` } });
    assert.equal(me.json().user.email, email);
  });
});
