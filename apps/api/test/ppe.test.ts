// EPI: catálogo, estoque transacional, entregas e devoluções.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALFA, BOTINA_BETA, EMAIL, LOGISTICA_BETA, LUVA, METALURGICA, OCULOS_VENCIDO, app, call, pool, uniq } from './helpers.js';

before(() => app.ready());
after(async () => { await app.close(); await pool.end(); });

async function workerOf(company: string, who = EMAIL.ana) {
  return (await call(who, 'GET', `/workers?companyId=${company}&pageSize=1`, ALFA)).json().items[0].id as string;
}
async function stockOf(item: string) {
  const s = (await call(EMAIL.ana, 'GET', `/ppe/stock?companyId=${METALURGICA}`, ALFA)).json().items;
  return s.find((x: { item_id: string }) => x.item_id === item)?.quantity ?? 0;
}

describe('entregas de EPI', () => {
  it('entrega baixa o estoque e guarda o CA; devolução com reaproveitamento repõe', async () => {
    const w = await workerOf(METALURGICA);
    const before = await stockOf(LUVA);
    const d = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA,
      { workerId: w, itemId: LUVA, quantity: 2, evidenceType: 'assinatura_digital', evidence: 'data:image/png;base64,AAAA' });
    assert.equal(d.statusCode, 201);
    assert.equal(await stockOf(LUVA), before - 2);
    const list = (await call(EMAIL.ana, 'GET', `/ppe/deliveries?workerId=${w}`, ALFA)).json().items;
    const row = list.find((x: { id: string }) => x.id === d.json().id);
    assert.equal(row.ca_number, '12345');
    assert.equal(row.has_evidence, true);

    assert.equal((await call(EMAIL.ana, 'POST', `/ppe/deliveries/${d.json().id}/return`, ALFA, { quantity: 1, restock: true })).statusCode, 200);
    assert.equal(await stockOf(LUVA), before - 1);
    assert.equal((await call(EMAIL.ana, 'POST', `/ppe/deliveries/${d.json().id}/return`, ALFA, { quantity: 5, restock: false })).statusCode, 422,
      'não devolve mais do que entregou');
  });

  it('CA vencido bloqueia a entrega', async () => {
    const r = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA,
      { workerId: await workerOf(METALURGICA), itemId: OCULOS_VENCIDO, quantity: 1, evidenceType: 'termo_aceite' });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error, 'ca_expired');
  });

  it('assinatura digital exige evidência', async () => {
    const r = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA,
      { workerId: await workerOf(METALURGICA), itemId: LUVA, quantity: 1, evidenceType: 'assinatura_digital' });
    assert.equal(r.statusCode, 422);
  });

  it('estoque insuficiente é recusado', async () => {
    const r = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA,
      { workerId: await workerOf(METALURGICA), itemId: LUVA, quantity: 999, evidenceType: 'termo_aceite' });
    assert.equal(r.json().error, 'insufficient_stock');
  });

  it('entregas simultâneas nunca deixam o estoque negativo', async () => {
    const item = (await call(EMAIL.ana, 'POST', '/ppe/items', ALFA,
      { name: uniq('Capacete'), caNumber: '99999', caValidUntil: '2099-12-31' })).json().id;
    await call(EMAIL.ana, 'POST', '/ppe/stock/in', ALFA, { companyId: METALURGICA, itemId: item, quantity: 5 });
    const w = await workerOf(METALURGICA);
    const results = await Promise.all(Array.from({ length: 12 }, () =>
      call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA, { workerId: w, itemId: item, quantity: 1, evidenceType: 'termo_aceite' })));
    assert.equal(results.filter((r) => r.statusCode === 201).length, 5);
    assert.equal(await stockOf(item), 0);
  });
});

describe('isolamento do EPI', () => {
  it('não entrega item de outro tenant nem para trabalhador de outro tenant', async () => {
    const w = await workerOf(METALURGICA);
    const a = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA, { workerId: w, itemId: BOTINA_BETA, quantity: 1, evidenceType: 'termo_aceite' });
    assert.equal(a.statusCode, 404);
    const betaWorker = (await call(EMAIL.bruno, 'GET', `/workers?companyId=${LOGISTICA_BETA}&pageSize=1`, '22222222-2222-2222-2222-222222222222')).json().items[0].id;
    const b = await call(EMAIL.ana, 'POST', '/ppe/deliveries', ALFA, { workerId: betaWorker, itemId: LUVA, quantity: 1, evidenceType: 'termo_aceite' });
    assert.equal(b.statusCode, 404);
  });
  it('entrada de estoque em empresa de outro tenant é bloqueada', async () => {
    const r = await call(EMAIL.ana, 'POST', '/ppe/stock/in', ALFA, { companyId: LOGISTICA_BETA, itemId: LUVA, quantity: 1 });
    assert.equal(r.statusCode, 403);
  });
  it('cliente vê só o estoque e as entregas da sua empresa', async () => {
    const s = (await call(EMAIL.carla, 'GET', '/ppe/stock', ALFA)).json().items;
    assert.ok(s.length > 0 && s.every((x: { company_id: string }) => x.company_id === METALURGICA));
    const d = (await call(EMAIL.carla, 'GET', '/ppe/deliveries?pageSize=100', ALFA)).json().items;
    assert.ok(d.every((x: { company: string }) => x.company === 'Metalúrgica Horizonte'));
  });
  it('cliente não cadastra item no catálogo', async () =>
    assert.equal((await call(EMAIL.carla, 'POST', '/ppe/items', ALFA, { name: 'X', caNumber: '1', caValidUntil: '2099-01-01' })).statusCode, 403));
});
