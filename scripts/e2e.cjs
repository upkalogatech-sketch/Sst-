// Teste E2E dos fluxos principais no navegador (Playwright).
// Requer API (ENABLE_DEV_LOGIN=true) e web rodando, com banco recém-resetado:
//   npm run db:reset && npm run dev:api & npm run dev:web &
//   node scripts/e2e.cjs [pasta-de-screenshots]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const BASE = process.env.E2E_URL ?? 'http://localhost:5173';
const OUT = process.argv[2];
const PASS = 'demo-senha-123';
let step = 0;
const errors = [];

async function shot(page, name) {
  if (OUT) await page.screenshot({ path: `${OUT}/${String(++step).padStart(2, '0')}-${name}.png` });
}

async function newPage(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2, ...opts });
  const page = await ctx.newPage();
  // 401/403 esperados (senha errada, acesso revogado) não contam como erro
  page.on('console', (m) => m.type() === 'error' && !/status of 40[13]/.test(m.text()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return page;
}

async function login(page, email, password = PASS) {
  await page.goto(BASE);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

(async () => {
  const browser = await chromium.launch();

  // 1. Login com senha errada e certa
  const ana = await newPage(browser);
  await login(ana, 'ana@alfa.test', 'senha-errada-1');
  await ana.getByText('E-mail ou senha incorretos.').waitFor();
  await shot(ana, 'login-erro');
  await login(ana, 'ana@alfa.test');
  await ana.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await ana.getByText('Plano').waitFor();
  await shot(ana, 'dashboard-consultoria');
  console.log('✓ login com senha');

  // 2. EPI: entrega com assinatura
  await ana.getByRole('button', { name: /EPI e estoque/ }).click();
  await ana.getByRole('button', { name: 'Registrar entrega' }).click();
  await ana.getByPlaceholder('Buscar por nome…').fill('Trabalhador Fictício 1');
  await ana.locator('.pick', { hasText: 'Metalúrgica' }).first().click();
  const epi = ana.getByRole('dialog').locator('select').first();
  const luva = await epi.locator('option', { hasText: 'Luva de vaqueta' }).getAttribute('value');
  await epi.selectOption(luva);
  assert.equal(await ana.locator('option', { hasText: 'CA VENCIDO' }).evaluate((o) => o.disabled), true, 'EPI com CA vencido desabilitado');
  const pad = ana.locator('canvas.sigpad');
  const b = await pad.boundingBox();
  await ana.mouse.move(b.x + 40, b.y + 120); await ana.mouse.down();
  for (let i = 0; i < 12; i++) await ana.mouse.move(b.x + 60 + i * 25, b.y + 60 + (i % 2) * 60);
  await ana.mouse.up();
  await shot(ana, 'entrega-epi-assinatura');
  await ana.getByRole('button', { name: 'Registrar entrega' }).last().click();
  await ana.getByRole('dialog').waitFor({ state: 'detached' });
  await ana.locator('tbody tr', { hasText: 'Luva de vaqueta' }).first().waitFor();
  await shot(ana, 'entregas-epi');
  await ana.getByRole('tab', { name: 'Estoque' }).click();
  await ana.locator('td', { hasText: '49' }).first().waitFor();
  await shot(ana, 'estoque-epi');
  console.log('✓ entrega de EPI com assinatura baixa o estoque');

  // 3. Convite de cliente
  await ana.getByRole('button', { name: /Usuários e acessos/ }).click();
  await ana.getByRole('button', { name: 'Convidar usuário' }).click();
  await ana.getByLabel('E-mail').fill('novo.cliente@construtora.test');
  await ana.getByLabel('Papel').selectOption('client_viewer');
  await ana.getByLabel('Construtora Sol').check();
  await ana.getByRole('button', { name: 'Criar convite' }).click();
  const link = await ana.getByLabel('Link do convite').inputValue();
  await shot(ana, 'convite-criado');
  await ana.getByRole('button', { name: 'Concluir' }).click();
  console.log('✓ convite criado');

  const guest = await newPage(browser);
  await guest.goto(link);
  await guest.getByText('Consulta (empresa cliente)').waitFor();
  await guest.getByLabel('Seu nome').fill('Novo Cliente');
  await guest.getByLabel('Crie uma senha').fill('senha-nova-12345');
  await guest.getByLabel('Confirme a senha').fill('senha-nova-12345');
  await shot(guest, 'aceite-convite');
  await guest.getByRole('button', { name: 'Aceitar convite' }).click();
  await guest.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await guest.getByRole('cell', { name: 'Construtora Sol' }).waitFor();
  assert.equal(await guest.getByRole('cell', { name: 'Metalúrgica Horizonte' }).count(), 0, 'cliente não vê outra empresa');
  await shot(guest, 'portal-novo-cliente');
  console.log('✓ convite aceito; cliente vê só a empresa do escopo');

  // 4. Revogação
  await ana.reload();
  await ana.getByRole('button', { name: /Usuários e acessos/ }).click();
  await ana.locator('tr', { hasText: 'Novo Cliente' }).getByRole('button', { name: 'Revogar' }).click();
  await ana.getByRole('button', { name: 'Revogar acesso' }).click();
  await ana.locator('tr', { hasText: 'Novo Cliente' }).getByText('Revogado').waitFor();
  await shot(ana, 'membros-revogado');
  await guest.getByRole('button', { name: /Funcionários/ }).click();
  await guest.getByText('Você não tem permissão para ver estes dados.').waitFor();
  console.log('✓ revogação corta o acesso na hora');

  // 5. Superadmin: onboarding
  const root = await newPage(browser);
  await login(root, 'admin@prospecta.test');
  await root.getByRole('heading', { name: 'Consultorias' }).waitFor();
  await shot(root, 'plataforma-consultorias');
  await root.getByRole('button', { name: 'Nova consultoria' }).click();
  await root.getByLabel('Nome da consultoria').fill('Gama Engenharia de Segurança');
  await root.getByLabel('E-mail do administrador').fill('admin@gama.test');
  await root.getByRole('button', { name: 'Criar e gerar convite' }).click();
  const adminLink = await root.getByLabel('Link do convite do administrador').inputValue();
  await root.getByRole('button', { name: 'Concluir' }).click();
  await root.getByRole('cell', { name: /Gama Engenharia/ }).waitFor();
  await root.getByRole('button', { name: /Planos e limites/ }).click();
  await root.getByRole('cell', { name: /Profissional/ }).waitFor();
  await shot(root, 'plataforma-planos');
  await root.getByRole('button', { name: /Auditoria/ }).click();
  await root.getByRole('cell', { name: 'Consultoria criada' }).waitFor();
  await shot(root, 'plataforma-auditoria');
  console.log('✓ superadmin cria consultoria e vê auditoria');

  const gama = await newPage(browser);
  await gama.goto(adminLink);
  await gama.getByLabel('Seu nome').fill('Admin Gama');
  await gama.getByLabel('Crie uma senha').fill('senha-gama-12345');
  await gama.getByLabel('Confirme a senha').fill('senha-gama-12345');
  await gama.getByRole('button', { name: 'Aceitar convite' }).click();
  await gama.getByText('Nenhuma empresa cadastrada.').waitFor();
  console.log('✓ admin da nova consultoria entra com carteira vazia');

  // 6. Mobile
  const mob = await newPage(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await login(mob, 'carla@metalurgica.test');
  await mob.getByRole('heading', { name: 'Dashboard' }).waitFor();
  const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'sem rolagem horizontal no mobile');
  await shot(mob, 'mobile-portal-cliente');
  await mob.getByRole('button', { name: 'Abrir menu' }).click();
  await mob.waitForTimeout(400); // transição do menu
  await shot(mob, 'mobile-menu');
  console.log('✓ mobile sem rolagem horizontal');

  await browser.close();
  if (errors.length) { console.error('Erros no console:', errors); process.exit(1); }
  console.log('\nTodos os fluxos passaram, sem erros no console.');
})().catch((e) => { console.error(e); process.exit(1); });
