// E2E do PGR (Playwright). Uso: node scripts/e2e-pgr.cjs <pasta> [url] [demo]
// Precisa de npm run db:reset antes (no modo real) e da API com ENABLE_DEV_LOGIN=true.
const { chromium } = require('playwright');
const OUT = process.argv[2], BASE = process.argv[3] || 'http://localhost:5173', DEMO = !!process.argv[4];
(async () => {
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' && !/40[134]|422|409/.test(m.text())) errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push(String(e)));
  const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });
  async function login(email) {
    await p.goto(BASE); await p.getByLabel('E-mail').or(p.getByRole('button', { name: 'Sair' })).first().waitFor(); if (await p.getByRole('button', { name: 'Sair' }).count()) await p.getByRole('button', { name: 'Sair' }).click();
    await p.getByLabel('E-mail').fill(email); await p.getByLabel('Senha').fill('demo-senha-123');
    await p.getByRole('button', { name: 'Entrar' }).click();
    await p.getByRole('button', { name: /Riscos e PGR/ }).click();
    await p.getByRole('heading', { name: 'Riscos e PGR' }).waitFor();
  }
  await login('ana@alfa.test');
  await p.locator('.toolbar select').first().selectOption({ label: 'Construtora Sol' });
  await p.getByRole('button', { name: /Iniciar PGR|Continuar rascunho/ }).click();
  await p.getByText('Rascunho', { exact: true }).first().waitFor();
  await p.getByRole('button', { name: 'Adicionar risco' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('Setor / GHE').fill('Obra');
  await dlg.getByLabel('Atividade ou função').fill('Pedreiro');
  await dlg.getByLabel('Categoria').selectOption('psicossocial');
  await dlg.getByLabel('Fator de risco psicossocial').fill('Jornadas extensas ou sem pausas adequadas');
  await dlg.getByLabel('Possíveis lesões ou agravos à saúde').fill('Fadiga, estresse, acidentes por desatenção');
  await dlg.getByLabel('Trabalhadores expostos').fill('5');
  await dlg.getByLabel('Probabilidade').selectOption('4'); await dlg.getByLabel('Severidade').selectOption('5');
  await dlg.getByText('Crítico (20)').waitFor();
  await shot('1-modal-risco');
  await dlg.getByRole('button', { name: 'Salvar' }).click(); await dlg.waitFor({ state: 'detached' });
  // publicar sem responsável e sem ação -> erro
  await p.getByRole('button', { name: 'Publicar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Publicar' }).click();
  await p.getByRole('dialog').getByText(/responsável técnico/).waitFor();
  await p.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await p.getByRole('button', { name: 'Dados do documento' }).click();
  await p.getByRole('dialog').getByLabel(/Responsável técnico/).fill('Téc. Segurança Fictício — registro 000000');
  await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await p.getByRole('button', { name: 'Publicar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Publicar' }).click();
  await p.getByRole('dialog').getByText(/alto ou crítico precisa/).waitFor();
  await p.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await p.getByRole('button', { name: '+ ação' }).click();
  await p.getByRole('dialog').getByLabel('Medida', { exact: true }).fill('Limitar horas extras e garantir pausas programadas');
  await p.getByRole('dialog').getByLabel('Responsável', { exact: true }).fill('Engenheiro da obra');
  await p.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await shot('2-rascunho');
  await p.getByRole('button', { name: 'Publicar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Publicar' }).click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await p.getByText('Vigente', { exact: true }).first().waitFor();
  // Metalúrgica: matriz e plano
  await p.getByRole('button', { name: 'Voltar às versões' }).click();
  if (DEMO) await p.locator('.toolbar select').first().selectOption({ label: 'Metalúrgica Horizonte' });
  await p.getByRole('button', { name: 'Abrir' }).first().click();
  await p.getByRole('tab', { name: 'Matriz de risco' }).click(); await shot('3-matriz');
  await p.getByRole('tab', { name: 'Plano de ação' }).click(); await shot('4-plano');
  await p.getByRole('tab', { name: 'Inventário de riscos' }).click(); await shot('5-inventario');
  // cliente
  await login('carla@metalurgica.test');
  if (!DEMO) { await p.getByText('Ainda não há PGR publicado para esta empresa.').waitFor(); }
  else { await p.getByRole('button', { name: 'Abrir' }).first().click(); await p.getByRole('tab', { name: 'Inventário de riscos' }).waitFor(); }
  if (await p.getByRole('button', { name: /Adicionar risco|Iniciar revisão|Publicar/ }).count()) throw new Error('cliente vê botões de edição');
  await shot('6-cliente');
  // celular
  await p.setViewportSize({ width: 390, height: 844 }); await shot('7-celular');
  const ov = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  console.log(JSON.stringify({ errs, overflow: ov }));
  await b.close();
})().catch(async (e) => { console.error('FALHOU', e.message); process.exit(1); });
