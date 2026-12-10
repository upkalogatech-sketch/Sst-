// PGR: inventário de riscos (com psicossociais), matriz, plano de ação, versões e isolamento.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALFA, BETA, CONSTRUTORA, EMAIL, LOGISTICA_BETA, METALURGICA, app, call, pool } from './helpers.js';

before(() => app.ready());
after(async () => { await app.close(); await pool.end(); });

const HAZARD = {
  sector: 'Produção', activity: 'Operador de linha', category: 'psicossocial',
  hazard: 'Metas excessivas e pressão por produtividade', source: 'Organização do trabalho',
  possibleDamage: 'Estresse, ansiedade, esgotamento', exposedCount: 12,
  existingControls: 'Nenhum', assessmentMethod: 'Questionário e entrevistas', probability: 4, severity: 4,
};

async function freshDraft(company = METALURGICA) {
  const list = (await call(EMAIL.ana, 'GET', `/pgr?companyId=${company}`, ALFA)).json().items;
  for (const d of list.filter((x: { status: string }) => x.status === 'draft'))
    await call(EMAIL.ana, 'DELETE', `/pgr/${d.id}`, ALFA);
  const r = await call(EMAIL.ana, 'POST', '/pgr', ALFA, { companyId: company });
  assert.equal(r.statusCode, 201);
  return r.json().id as string;
}
const doc = async (id: string, who = EMAIL.ana) => call(who, 'GET', `/pgr/${id}`, ALFA);

describe('inventário e matriz de risco', () => {
  it('calcula pontuação e nível pela matriz 5x5', async () => {
    const id = await freshDraft();
    const cases: [number, number, string][] = [[1, 4, 'baixo'], [3, 3, 'moderado'], [4, 4, 'alto'], [5, 4, 'critico']];
    for (const [p, s, lvl] of cases) {
      const r = await call(EMAIL.ana, 'POST', `/pgr/${id}/hazards`, ALFA, { ...HAZARD, probability: p, severity: s });
      assert.equal(r.statusCode, 201);
      assert.equal(r.json().risk_score, p * s);
      assert.equal(r.json().risk_level, lvl);
    }
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/${id}/hazards`, ALFA, { ...HAZARD, probability: 6 })).statusCode, 400);
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/${id}/hazards`, ALFA, { ...HAZARD, category: 'outro' })).statusCode, 400);
  });

  it('só existe um rascunho por empresa, mesmo com pedidos simultâneos', async () => {
    await freshDraft(CONSTRUTORA);
    const list = (await call(EMAIL.ana, 'GET', `/pgr?companyId=${CONSTRUTORA}`, ALFA)).json().items;
    await call(EMAIL.ana, 'DELETE', `/pgr/${list.find((x: { status: string }) => x.status === 'draft').id}`, ALFA);
    const rs = await Promise.all(Array.from({ length: 5 }, () => call(EMAIL.ana, 'POST', '/pgr', ALFA, { companyId: CONSTRUTORA })));
    assert.deepEqual(rs.map((r) => r.statusCode).sort(), [201, 409, 409, 409, 409]);
  });
});

describe('publicação e versões', () => {
  it('exige responsável, inventário e ação para riscos altos', async () => {
    const id = await freshDraft();
    // a nova versão herda dados da anterior: zera para testar cada exigência
    for (const h of (await doc(id)).json().hazards) await call(EMAIL.ana, 'DELETE', `/pgr/hazards/${h.id}`, ALFA);
    await call(EMAIL.ana, 'PATCH', `/pgr/${id}`, ALFA, { responsible: '' });
    let r = await call(EMAIL.ana, 'POST', `/pgr/${id}/publish`, ALFA);
    assert.equal(r.json().error, 'pgr_responsible_required');
    await call(EMAIL.ana, 'PATCH', `/pgr/${id}`, ALFA, { responsible: 'Eng. Fictício — CREA 000000' });
    r = await call(EMAIL.ana, 'POST', `/pgr/${id}/publish`, ALFA);
    assert.equal(r.json().error, 'pgr_empty');
    const h = (await call(EMAIL.ana, 'POST', `/pgr/${id}/hazards`, ALFA, HAZARD)).json().id;
    r = await call(EMAIL.ana, 'POST', `/pgr/${id}/publish`, ALFA);
    assert.equal(r.json().error, 'pgr_action_required');
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/hazards/${h}/actions`, ALFA,
      { measure: 'Revisar metas com participação dos trabalhadores', controlType: 'administrativa', dueDate: '2000-01-01' })).statusCode, 201);
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/${id}/publish`, ALFA)).statusCode, 200);
    const d = (await doc(id)).json();
    assert.equal(d.status, 'published');
    assert.equal(d.actions[0].overdue, true, 'ação com prazo vencido aparece como atrasada');
  });

  it('documento publicado é imutável; só o acompanhamento das ações muda', async () => {
    const pub = (await call(EMAIL.ana, 'GET', `/pgr?companyId=${METALURGICA}`, ALFA)).json().items
      .find((x: { status: string }) => x.status === 'published');
    const d = (await doc(pub.id)).json();
    const h = d.hazards[0].id; const a = d.actions[0].id;
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/${pub.id}/hazards`, ALFA, HAZARD)).json().error, 'pgr_locked');
    assert.equal((await call(EMAIL.ana, 'PUT', `/pgr/hazards/${h}`, ALFA, { ...HAZARD, probability: 1 })).json().error, 'pgr_locked');
    assert.equal((await call(EMAIL.ana, 'DELETE', `/pgr/hazards/${h}`, ALFA)).json().error, 'pgr_locked');
    assert.equal((await call(EMAIL.ana, 'PATCH', `/pgr/${pub.id}`, ALFA, { responsible: 'Outro' })).json().error, 'pgr_locked');
    assert.equal((await call(EMAIL.ana, 'DELETE', `/pgr/${pub.id}`, ALFA)).json().error, 'pgr_locked');
    assert.equal((await call(EMAIL.ana, 'PATCH', `/pgr/actions/${a}`, ALFA, { measure: 'trocar' })).json().error, 'pgr_locked');
    const ok = await call(EMAIL.ana, 'PATCH', `/pgr/actions/${a}`, ALFA, { status: 'em_andamento' });
    assert.equal(ok.statusCode, 200);
    assert.equal((await doc(pub.id)).json().actions[0].status, 'em_andamento');
  });

  it('nova versão copia inventário e ações abertas; publicar substitui a anterior', async () => {
    const before = (await call(EMAIL.ana, 'GET', `/pgr?companyId=${METALURGICA}`, ALFA)).json().items
      .find((x: { status: string }) => x.status === 'published');
    const id = await freshDraft();
    const d = (await doc(id)).json();
    assert.equal(d.version, before.version + 1);
    assert.equal(d.hazards.length, before.hazards);
    assert.equal(d.responsible, 'Eng. Fictício — CREA 000000');
    assert.ok(d.actions.every((a: { status: string }) => ['planejada', 'em_andamento'].includes(a.status)));
    assert.equal((await call(EMAIL.ana, 'POST', `/pgr/${id}/publish`, ALFA)).statusCode, 200);
    const list = (await call(EMAIL.ana, 'GET', `/pgr?companyId=${METALURGICA}`, ALFA)).json().items;
    assert.equal(list.filter((x: { status: string }) => x.status === 'published').length, 1);
    assert.equal(list.find((x: { id: string }) => x.id === before.id).status, 'superseded');
  });
});

describe('acesso ao PGR', () => {
  it('cliente vê só versões publicadas da sua empresa e não edita', async () => {
    const draft = await freshDraft();
    const items = (await call(EMAIL.carla, 'GET', '/pgr', ALFA)).json().items;
    assert.ok(items.length > 0);
    assert.ok(items.every((x: { status: string; company_id: string }) => x.status !== 'draft' && x.company_id === METALURGICA));
    assert.equal((await doc(draft, EMAIL.carla)).statusCode, 404, 'rascunho não existe para o cliente');
  });

  it('cliente não cria versão nem altera ações', async () => {
    assert.equal((await call(EMAIL.carla, 'POST', '/pgr', ALFA, { companyId: METALURGICA })).statusCode, 403);
    const pub = (await call(EMAIL.carla, 'GET', '/pgr', ALFA)).json().items.find((x: { status: string }) => x.status === 'published');
    const a = (await doc(pub.id, EMAIL.carla)).json().actions[0].id;
    assert.equal((await call(EMAIL.carla, 'PATCH', `/pgr/actions/${a}`, ALFA, { status: 'concluida' })).statusCode, 403);
  });

  it('outra consultoria não vê nem altera o PGR', async () => {
    const id = await freshDraft();
    assert.equal((await call(EMAIL.bruno, 'GET', `/pgr/${id}`, BETA)).statusCode, 404);
    assert.equal((await call(EMAIL.bruno, 'POST', `/pgr/${id}/hazards`, BETA, HAZARD)).statusCode, 404);
    assert.equal((await call(EMAIL.bruno, 'DELETE', `/pgr/${id}`, BETA)).statusCode, 404);
    assert.equal((await call(EMAIL.bruno, 'GET', `/pgr/${id}`, ALFA)).statusCode, 403);
    assert.equal((await call(EMAIL.ana, 'POST', '/pgr', ALFA, { companyId: LOGISTICA_BETA })).statusCode, 403);
    assert.ok((await call(EMAIL.bruno, 'GET', '/pgr', BETA)).json().items.every((x: { company_id: string }) => x.company_id !== METALURGICA));
  });
});
