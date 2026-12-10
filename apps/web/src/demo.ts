// MODO DEMONSTRAÇÃO (VITE_DEMO=1): backend simulado em memória, no navegador.
// Reproduz as regras da API real (papéis, escopos, limites, estoque, CA) só para
// apresentação. NÃO tem segurança real: qualquer pessoa pode editar estes dados
// pelo console do navegador. Os dados são fictícios e somem ao recarregar.
type R = Record<string, any>;
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const day = (d: number) => { const t = new Date(); t.setDate(t.getDate() + d); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const today = () => day(0);
const tok = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

const A = 't-alfa', B = 't-beta', PRO = 'p-pro', STARTER = 'p-starter';
const db = {
  plans: [
    { id: PRO, code: 'pro', name: 'Profissional (rascunho)', max_companies: null, max_workers: null, max_users: 25, modules: ['epi', 'documentos', 'pgr', 'medicina', 'treinamentos', 'esocial'] },
    { id: STARTER, code: 'starter', name: 'Inicial (rascunho)', max_companies: 5, max_workers: 500, max_users: 5, modules: ['epi', 'documentos'] },
  ] as R[],
  tenants: [
    { id: A, slug: 'alfa-sst', name: 'Alfa Segurança Ocupacional', status: 'active', created_at: now() },
    { id: B, slug: 'beta-sst', name: 'Beta Consultoria SST', status: 'active', created_at: now() },
  ] as R[],
  subs: [{ tenant_id: A, plan_id: PRO, status: 'trialing' }, { tenant_id: B, plan_id: STARTER, status: 'trialing' }] as R[],
  users: [
    { id: 'u-root', email: 'admin@prospecta.test', name: 'Superadmin Demo', is_platform_admin: true, password: 'demo-senha-123' },
    { id: 'u-ana', email: 'ana@alfa.test', name: 'Ana (Alfa admin)', is_platform_admin: false, password: 'demo-senha-123' },
    { id: 'u-bruno', email: 'bruno@beta.test', name: 'Bruno (Beta admin)', is_platform_admin: false, password: 'demo-senha-123' },
    { id: 'u-carla', email: 'carla@metalurgica.test', name: 'Carla (cliente Metalúrgica)', is_platform_admin: false, password: 'demo-senha-123' },
  ] as R[],
  members: [
    { tenant_id: A, user_id: 'u-ana', role: 'tenant_admin', status: 'active' },
    { tenant_id: B, user_id: 'u-bruno', role: 'tenant_admin', status: 'active' },
    { tenant_id: A, user_id: 'u-carla', role: 'client_admin', status: 'active' },
  ] as R[],
  scopes: [{ tenant_id: A, user_id: 'u-carla', company_id: 'c-met' }] as R[],
  companies: [
    { tenant_id: A, id: 'c-met', name: 'Metalúrgica Horizonte', cnpj: null, status: 'active' },
    { tenant_id: A, id: 'c-sol', name: 'Construtora Sol', cnpj: null, status: 'active' },
    { tenant_id: B, id: 'c-log', name: 'Logística Central', cnpj: null, status: 'active' },
    { tenant_id: B, id: 'c-vale', name: 'Indústria Vale', cnpj: null, status: 'active' },
  ] as R[],
  workers: [] as R[],
  items: [
    { tenant_id: A, id: 'i-luva', name: 'Luva de vaqueta', ca_number: '12345', ca_valid_until: day(365), unit: 'un', active: true },
    { tenant_id: A, id: 'i-plug', name: 'Protetor auricular plug', ca_number: '23456', ca_valid_until: day(200), unit: 'un', active: true },
    { tenant_id: A, id: 'i-oculos', name: 'Óculos de proteção (CA vencido)', ca_number: '34567', ca_valid_until: day(-10), unit: 'un', active: true },
    { tenant_id: B, id: 'i-botina', name: 'Botina de segurança', ca_number: '45678', ca_valid_until: day(300), unit: 'par', active: true },
  ] as R[],
  stock: [
    { tenant_id: A, company_id: 'c-met', item_id: 'i-luva', quantity: 50 },
    { tenant_id: A, company_id: 'c-met', item_id: 'i-plug', quantity: 200 },
    { tenant_id: A, company_id: 'c-met', item_id: 'i-oculos', quantity: 10 },
    { tenant_id: B, company_id: 'c-log', item_id: 'i-botina', quantity: 30 },
  ] as R[],
  deliveries: [] as R[],
  invites: [] as R[],
  sessions: new Map<string, string>(),
  audit: [] as R[],
  pgrDocs: [] as R[],
  pgrHazards: [] as R[],
  pgrActions: [] as R[],
};
for (let i = 1; i <= 12; i++) db.workers.push({ tenant_id: A, company_id: 'c-met', id: uid(), name: `Trabalhador Fictício ${i}`, job_title: 'Operador', status: 'active' });
for (let i = 1; i <= 5; i++) db.workers.push({ tenant_id: A, company_id: 'c-sol', id: uid(), name: `Pedreiro Fictício ${i}`, job_title: 'Pedreiro', status: 'active' });
for (let i = 1; i <= 7; i++) db.workers.push({ tenant_id: B, company_id: 'c-log', id: uid(), name: `Conferente Fictício ${i}`, job_title: 'Conferente', status: 'active' });

// PGR fictício publicado para a Metalúrgica (dados de exemplo, não reais).
{
  const d = { tenant_id: A, company_id: 'c-met', id: 'pgr-met-1', version: 1, status: 'published', responsible: 'Eng. de Segurança Fictício — registro 000000',
    scope_note: 'Abrange todos os setores da unidade Matriz. Riscos psicossociais avaliados por questionário anônimo e rodas de conversa com os trabalhadores.',
    created_by: 'u-ana', created_at: now(), published_at: now(), published_by: 'u-ana' };
  db.pgrDocs.push(d);
  const H = (sector: string, activity: string, category: string, hazard: string, source: string, possible_damage: string, exposed_count: number, existing_controls: string, assessment_method: string, probability: number, severity: number) => {
    const h = { tenant_id: A, pgr_id: d.id, id: uid(), sector, activity, category, hazard, source, possible_damage, exposed_count, existing_controls, assessment_method, probability, severity };
    db.pgrHazards.push(h); return h.id;
  };
  const Ac = (hazard_id: string, measure: string, control_type: string, responsible: string, due: number, status = 'planejada') =>
    db.pgrActions.push({ tenant_id: A, hazard_id, id: uid(), measure, control_type, responsible, due_date: day(due), status, completed_at: status === 'concluida' ? day(-5) : null, created_at: now() });
  const h1 = H('Produção', 'Operador de prensa', 'fisico', 'Ruído contínuo acima do nível de ação', 'Prensas e esmerilhadeiras', 'Perda auditiva induzida por ruído', 12, 'Protetor auricular plug', 'Dosimetria', 4, 4);
  Ac(h1, 'Enclausurar as prensas e instalar atenuadores', 'engenharia', 'Manutenção', 90);
  Ac(h1, 'Programa de conservação auditiva com audiometrias', 'administrativa', 'SESMT', -3);
  const h2 = H('Produção', 'Operador de linha', 'psicossocial', 'Metas excessivas ou inatingíveis', 'Organização do trabalho', 'Estresse, ansiedade, esgotamento', 12, 'Nenhum', 'Questionário anônimo e rodas de conversa', 4, 4);
  Ac(h2, 'Revisar metas com participação dos trabalhadores', 'administrativa', 'Gerência de produção', 30, 'em_andamento');
  const h3 = H('Administrativo', 'Atendimento a fornecedores', 'psicossocial', 'Falta de clareza de papéis e responsabilidades', 'Gestão', 'Estresse, conflitos', 4, 'Reuniões semanais', 'Entrevistas', 3, 2);
  Ac(h3, 'Descrever funções e divulgar fluxos', 'administrativa', 'RH', 60);
  const h4 = H('Expedição', 'Auxiliar de carga', 'ergonomico', 'Levantamento manual de peso', 'Movimentação de caixas', 'Lombalgia, lesões musculoesqueléticas', 5, 'Treinamento de postura', 'Avaliação ergonômica preliminar', 3, 3);
  Ac(h4, 'Adquirir carrinho hidráulico', 'engenharia', 'Compras', 45, 'concluida');
  H('Produção', 'Soldador', 'quimico', 'Fumos metálicos de solda', 'Solda MIG', 'Irritação respiratória, siderose', 3, 'Exaustão local, respirador PFF2', 'Avaliação qualitativa', 2, 3);
  const h6 = H('Manutenção', 'Mecânico', 'acidente', 'Partes móveis sem proteção', 'Correias de transmissão', 'Amputação, esmagamento', 2, 'Bloqueio e etiquetagem', 'Inspeção', 3, 5);
  Ac(h6, 'Instalar proteções fixas nas correias (NR-12)', 'engenharia', 'Manutenção', 15);
}

class E extends Error { constructor(public status: number, public code: string) { super(code); } }
const fail = (s: number, c: string): never => { throw new E(s, c); };

const role = (u: string, t: string) => {
  const tn = db.tenants.find((x) => x.id === t);
  if (!tn || !['active', 'onboarding'].includes(tn.status)) return null;
  return db.members.find((m) => m.tenant_id === t && m.user_id === u && m.status === 'active')?.role ?? null;
};
const sees = (u: string, t: string, c: string) => {
  const r = role(u, t);
  if (!r || !db.companies.some((x) => x.tenant_id === t && x.id === c)) return false;
  return r.startsWith('tenant') || db.scopes.some((s) => s.tenant_id === t && s.user_id === u && s.company_id === c);
};
function limit(t: string, kind: 'companies' | 'workers' | 'users') {
  const s = db.subs.find((x) => x.tenant_id === t) ?? fail(409, 'no_subscription');
  if (s.status === 'suspended') fail(409, 'subscription_suspended');
  const p = db.plans.find((x) => x.id === s.plan_id)!;
  const used = kind === 'companies' ? db.companies.filter((c) => c.tenant_id === t).length
    : kind === 'workers' ? db.workers.filter((w) => w.tenant_id === t && w.status === 'active').length
    : db.members.filter((m) => m.tenant_id === t && m.status === 'active').length;
  const max = p[`max_${kind}`];
  if (max != null && used >= max) fail(409, 'plan_limit_reached');
}
const counts = (t: string) => ({
  companies: db.companies.filter((c) => c.tenant_id === t).length,
  workers: db.workers.filter((w) => w.tenant_id === t && w.status === 'active').length,
  users: db.members.filter((m) => m.tenant_id === t && m.status === 'active').length,
});
const page = <T,>(rows: T[], q: URLSearchParams) => {
  const p = +(q.get('page') ?? 1), ps = +(q.get('pageSize') ?? 20);
  return { items: rows.slice((p - 1) * ps, p * ps), total: rows.length, page: p, pageSize: ps };
};
const log = (t: string | null, u: string, action: string, id: string) => db.audit.unshift({ id: db.audit.length + 1, tenant_id: t, actor_user_id: u, action, entity_id: id, created_at: now() });
const session = (u: string) => { const s = tok(); db.sessions.set(s, u); return s; };

function route(method: string, path: string, q: URLSearchParams, b: R, token: string | null, tenant: string | null): any {
  const u = token ? db.sessions.get(token) ?? null : null;
  const M = (re: RegExp) => path.match(re);
  const need = () => u ?? fail(401, 'unauthenticated');
  const ten = (...roles: string[]) => {
    const me = need(); const r = tenant ? role(me, tenant) : null;
    if (!r || (roles.length && !roles.includes(r))) fail(403, 'forbidden');
    return { me, t: tenant!, r: r! };
  };
  const plat = () => { const me = need(); if (!db.users.find((x) => x.id === me)?.is_platform_admin) fail(403, 'forbidden'); return me; };
  const ALL: string[] = [], STAFF = ['tenant_admin', 'tenant_professional'], OPER = [...STAFF, 'client_admin'];

  // ---- auth
  if (method === 'POST' && path === '/auth/login') {
    const x = db.users.find((y) => y.email === String(b.email).toLowerCase());
    if (!x || x.password !== b.password) fail(401, 'invalid_credentials');
    return { token: session(x!.id) };
  }
  if (method === 'POST' && path === '/auth/dev-login') {
    const x = db.users.find((y) => y.email === b.email) ?? fail(401, 'unauthenticated');
    return { token: session(x.id) };
  }
  if (method === 'POST' && path === '/auth/logout') { db.sessions.delete(token!); return { ok: true }; }
  if (path === '/me') {
    const me = need(); const x = db.users.find((y) => y.id === me)!;
    return { user: { id: x.id, email: x.email, name: x.name, is_platform_admin: x.is_platform_admin },
      memberships: db.members.filter((m) => m.user_id === me && role(me, m.tenant_id)).map((m) => {
        const tn = db.tenants.find((y) => y.id === m.tenant_id)!; return { tenant_id: tn.id, tenant_name: tn.name, tenant_slug: tn.slug, role: m.role }; }) };
  }

  // ---- convites públicos
  let m = M(/^\/invitations\/by-token\/([^/]+)(\/accept)?$/);
  if (m) {
    const inv = db.invites.find((i) => i.token === m![1] && !i.accepted_at && !i.revoked_at && i.expires_at > now());
    const tn = inv && db.tenants.find((t) => t.id === inv.tenant_id && ['active', 'onboarding'].includes(t.status));
    if (!inv || !tn) fail(404, 'invitation_invalid');
    const existing = db.users.find((x) => x.email === inv!.email);
    if (!m[2]) return { tenant_name: tn!.name, role: inv!.role, email_hint: inv!.email.slice(0, 2) + '***@' + inv!.email.split('@')[1], user_exists: !!existing };
    let id = existing?.id;
    if (existing && u !== existing.id) fail(401, 'login_required');
    const prev = db.members.find((x) => x.tenant_id === inv!.tenant_id && x.user_id === id);
    if (!prev || prev.status !== 'active') limit(inv!.tenant_id, 'users');
    if (!existing) {
      if (!b.password || String(b.name ?? '').trim().length < 2) fail(422, 'name_and_password_required');
      id = uid(); db.users.push({ id, email: inv!.email, name: String(b.name).trim(), is_platform_admin: false, password: b.password });
    }
    if (prev) Object.assign(prev, { role: inv!.role, status: 'active' }); else db.members.push({ tenant_id: inv!.tenant_id, user_id: id, role: inv!.role, status: 'active' });
    db.scopes = db.scopes.filter((s) => !(s.tenant_id === inv!.tenant_id && s.user_id === id));
    inv!.company_ids.forEach((c: string) => db.scopes.push({ tenant_id: inv!.tenant_id, user_id: id, company_id: c }));
    inv!.accepted_at = now();
    return { token: u === id ? undefined : session(id!) };
  }

  // ---- cadastros
  if (path === '/companies' && method === 'GET') {
    const { me, t } = ten();
    return { items: db.companies.filter((c) => c.tenant_id === t && sees(me, t, c.id)).sort((a, z) => a.name.localeCompare(z.name))
      .map((c) => ({ ...c, workers: db.workers.filter((w) => w.company_id === c.id && w.status === 'active').length })) };
  }
  if (path === '/companies' && method === 'POST') {
    const { me, t } = ten('tenant_admin'); limit(t, 'companies');
    const c = { tenant_id: t, id: uid(), name: String(b.name).trim(), cnpj: b.cnpj ?? null, status: 'active' };
    db.companies.push(c); log(t, me, 'company.create', c.id); return c;
  }
  if (path === '/workers' && method === 'GET') {
    const { me, t } = ten(...ALL); const c = q.get('companyId'), s = q.get('q')?.toLowerCase();
    return page(db.workers.filter((w) => w.tenant_id === t && sees(me, t, w.company_id) && (!c || w.company_id === c) && (!s || w.name.toLowerCase().includes(s)))
      .sort((a, z) => a.name.localeCompare(z.name)).map((w) => ({ ...w, company: db.companies.find((c2) => c2.id === w.company_id)!.name })), q);
  }
  if (path === '/workers' && method === 'POST') {
    const { me, t } = ten(...OPER); if (!sees(me, t, b.companyId)) fail(403, 'forbidden'); limit(t, 'workers');
    const w = { tenant_id: t, company_id: b.companyId, id: uid(), name: String(b.name).trim(), job_title: b.jobTitle ?? null, status: 'active' };
    db.workers.push(w); log(t, me, 'worker.create', w.id); return w;
  }
  if (path === '/usage') {
    const { t } = ten('tenant_admin'); const s = db.subs.find((x) => x.tenant_id === t)!; const p = db.plans.find((x) => x.id === s.plan_id)!; const k = counts(t);
    return { plan_name: p.name, subscription_status: s.status, modules: p.modules, ...k, max_companies: p.max_companies, max_workers: p.max_workers, max_users: p.max_users };
  }

  // ---- acessos
  if (path === '/members') {
    const { t } = ten('tenant_admin');
    return { items: db.members.filter((x) => x.tenant_id === t).map((x) => { const us = db.users.find((y) => y.id === x.user_id)!;
      return { id: us.id, name: us.name, email: us.email, role: x.role, status: x.status, company_ids: db.scopes.filter((s) => s.tenant_id === t && s.user_id === us.id).map((s) => s.company_id) }; }) };
  }
  if ((m = M(/^\/members\/([^/]+)\/revoke$/))) {
    const { me, t } = ten('tenant_admin'); if (m[1] === me) fail(422, 'cannot_revoke_self');
    const x = db.members.find((y) => y.tenant_id === t && y.user_id === m![1]) ?? fail(404, 'not_found'); x.status = 'revoked'; log(t, me, 'membership.revoke', m[1]); return { ok: true };
  }
  if ((m = M(/^\/members\/([^/]+)\/scopes$/))) {
    const { me, t } = ten('tenant_admin');
    if (!db.members.some((y) => y.tenant_id === t && y.user_id === m![1])) fail(404, 'not_found');
    if (b.companyIds.some((c: string) => !db.companies.some((x) => x.tenant_id === t && x.id === c))) fail(422, 'invalid_reference');
    db.scopes = db.scopes.filter((s) => !(s.tenant_id === t && s.user_id === m![1]));
    b.companyIds.forEach((c: string) => db.scopes.push({ tenant_id: t, user_id: m![1], company_id: c })); log(t, me, 'membership.scopes', m[1]); return { ok: true };
  }
  if (path === '/invitations' && method === 'GET') { const { t } = ten('tenant_admin'); return { items: db.invites.filter((i) => i.tenant_id === t).map(({ token: _x, ...i }) => i) }; }
  if (path === '/invitations' && method === 'POST') {
    const { me, t } = ten('tenant_admin'); const client = String(b.role).startsWith('client');
    if (client && !b.companyIds?.length) fail(422, 'company_scope_required');
    if ((b.companyIds ?? []).some((c: string) => !db.companies.some((x) => x.tenant_id === t && x.id === c))) fail(422, 'company_not_in_tenant');
    const i = { tenant_id: t, id: uid(), email: String(b.email).toLowerCase(), role: b.role, company_ids: client ? b.companyIds : [], token: tok(),
      created_at: now(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), accepted_at: null, revoked_at: null };
    db.invites.unshift(i); log(t, me, 'invitation.create', i.id); return { ...i, acceptPath: `#convite-${i.token}` };
  }
  if ((m = M(/^\/invitations\/([^/]+)\/revoke$/))) {
    const { me, t } = ten('tenant_admin'); const i = db.invites.find((x) => x.tenant_id === t && x.id === m![1] && !x.accepted_at && !x.revoked_at) ?? fail(404, 'not_found');
    i.revoked_at = now(); log(t, me, 'invitation.revoke', i.id); return { ok: true };
  }

  // ---- EPI
  const expired = (d: string) => d < today();
  if (path === '/ppe/items' && method === 'GET') { const { t } = ten(); return { items: db.items.filter((i) => i.tenant_id === t).map((i): R => ({ ...i, ca_expired: expired(i.ca_valid_until) })).sort((a, z) => a.name.localeCompare(z.name)) }; }
  if (path === '/ppe/items' && method === 'POST') {
    const { me, t } = ten(...STAFF); const i = { tenant_id: t, id: uid(), name: b.name, ca_number: b.caNumber, ca_valid_until: b.caValidUntil, unit: b.unit || 'un', active: true };
    db.items.push(i); log(t, me, 'ppe_item.create', i.id); return i;
  }
  if (path === '/ppe/stock' && method === 'GET') {
    const { me, t } = ten(); const c = q.get('companyId');
    return { items: db.stock.filter((s) => s.tenant_id === t && sees(me, t, s.company_id) && (!c || s.company_id === c)).map((s) => {
      const i = db.items.find((x) => x.id === s.item_id)!; return { ...s, company: db.companies.find((x) => x.id === s.company_id)!.name, item: i.name, ca_number: i.ca_number, ca_valid_until: i.ca_valid_until, ca_expired: expired(i.ca_valid_until) }; }) };
  }
  if (path === '/ppe/stock/in') {
    const { me, t } = ten(...OPER); if (!sees(me, t, b.companyId)) fail(403, 'forbidden');
    if (!db.items.some((i) => i.tenant_id === t && i.id === b.itemId)) fail(404, 'item_not_found');
    let s = db.stock.find((x) => x.tenant_id === t && x.company_id === b.companyId && x.item_id === b.itemId);
    if (!s) { s = { tenant_id: t, company_id: b.companyId, item_id: b.itemId, quantity: 0 }; db.stock.push(s); }
    s.quantity += b.quantity; return { quantity: s.quantity };
  }
  if (path === '/ppe/deliveries' && method === 'GET') {
    const { me, t } = ten(); const c = q.get('companyId'), w = q.get('workerId');
    return page(db.deliveries.filter((d) => d.tenant_id === t && sees(me, t, d.company_id) && (!c || d.company_id === c) && (!w || d.worker_id === w)).map((d) => ({
      ...d, worker: db.workers.find((x) => x.id === d.worker_id)!.name, item: db.items.find((x) => x.id === d.item_id)!.name,
      company: db.companies.find((x) => x.id === d.company_id)!.name, delivered_by: db.users.find((x) => x.id === d.delivered_by)?.name ?? null })), q);
  }
  if (path === '/ppe/deliveries' && method === 'POST') {
    const { me, t } = ten(...OPER);
    if (b.evidenceType === 'assinatura_digital' && !b.evidence) fail(422, 'evidence_required');
    const w = db.workers.find((x) => x.tenant_id === t && x.id === b.workerId);
    if (!w || !sees(me, t, w.company_id)) fail(404, 'worker_not_found');
    const i = db.items.find((x) => x.tenant_id === t && x.id === b.itemId) ?? fail(404, 'item_not_found');
    if (expired(i.ca_valid_until)) fail(409, 'ca_expired');
    const s = db.stock.find((x) => x.tenant_id === t && x.company_id === w!.company_id && x.item_id === i.id);
    if (!s || s.quantity < b.quantity) fail(409, 'insufficient_stock');
    s!.quantity -= b.quantity;
    const d = { tenant_id: t, company_id: w!.company_id, id: uid(), worker_id: w!.id, item_id: i.id, ca_number: i.ca_number, ca_valid_until: i.ca_valid_until,
      quantity: b.quantity, delivered_at: now(), delivered_by: me, evidence_type: b.evidenceType, has_evidence: !!b.evidence, returned_qty: 0, returned_at: null };
    db.deliveries.unshift(d); log(t, me, 'ppe.deliver', d.id); return { id: d.id };
  }
  if ((m = M(/^\/ppe\/deliveries\/([^/]+)\/return$/))) {
    const { me, t } = ten(...OPER); const d = db.deliveries.find((x) => x.tenant_id === t && x.id === m![1]);
    if (!d || !sees(me, t, d.company_id)) fail(404, 'delivery_not_found');
    if (b.quantity < 1 || d!.returned_qty + b.quantity > d!.quantity) fail(422, 'invalid_quantity');
    d!.returned_qty += b.quantity; d!.returned_at = now();
    if (b.restock) db.stock.find((x) => x.tenant_id === t && x.company_id === d!.company_id && x.item_id === d!.item_id)!.quantity += b.quantity;
    return { ok: true };
  }

  // ---- PGR (espelha as regras da migração 005)
  const levelOf = (p: number, s: number) => { const x = p * s; return x <= 4 ? 'baixo' : x <= 9 ? 'moderado' : x <= 16 ? 'alto' : 'critico'; };
  const hz = (h: R): R => ({ ...h, risk_score: h.probability * h.severity, risk_level: levelOf(h.probability, h.severity) });
  const openA = (a: R) => ['planejada', 'em_andamento'].includes(a.status);
  const act = (a: R): R => ({ ...a, overdue: openA(a) && !!a.due_date && a.due_date < today() });
  const visDoc = (me: string, t: string, r: string, d?: R) => !!d && d.tenant_id === t && sees(me, t, d.company_id) && (d.status !== 'draft' || STAFF.includes(r));
  const docOf = (me: string, t: string, r: string, id: string) => { const d = db.pgrDocs.find((x) => x.id === id); return visDoc(me, t, r, d) ? d! : fail(404, 'pgr_not_found'); };
  const hazOf = (me: string, t: string, r: string, id: string) => { const h = db.pgrHazards.find((x) => x.tenant_id === t && x.id === id) ?? fail(404, 'pgr_not_found'); return { h, d: docOf(me, t, r, h.pgr_id) }; };
  const draftOnly = (d: R) => { if (d.status !== 'draft') fail(409, 'pgr_locked'); };
  const hazardFields = (b: R) => ({ sector: b.sector, activity: b.activity ?? null, category: b.category, hazard: b.hazard, source: b.source ?? null,
    possible_damage: b.possibleDamage, exposed_count: b.exposedCount ?? null, existing_controls: b.existingControls ?? null,
    assessment_method: b.assessmentMethod ?? null, probability: +b.probability, severity: +b.severity });
  if (path === '/pgr' && method === 'GET') {
    const { me, t, r } = ten(); const c = q.get('companyId');
    return { items: db.pgrDocs.filter((d) => visDoc(me, t, r, d) && (!c || d.company_id === c)).sort((a, z) => z.version - a.version).map((d) => {
      const hs = db.pgrHazards.filter((h) => h.pgr_id === d.id).map(hz); const ids = new Set(hs.map((h) => h.id));
      const as = db.pgrActions.filter((a) => ids.has(a.hazard_id)).map(act);
      return { ...d, company: db.companies.find((x) => x.id === d.company_id)!.name, hazards: hs.length,
        high_risks: hs.filter((h) => ['alto', 'critico'].includes(h.risk_level)).length, psychosocial: hs.filter((h) => h.category === 'psicossocial').length,
        open_actions: as.filter(openA).length, overdue_actions: as.filter((a) => a.overdue).length };
    }) };
  }
  if (path === '/pgr' && method === 'POST') {
    const { me, t } = ten(...STAFF);
    if (!db.companies.some((c) => c.tenant_id === t && c.id === b.companyId)) fail(403, 'forbidden');
    const mine = db.pgrDocs.filter((d) => d.tenant_id === t && d.company_id === b.companyId);
    if (mine.some((d) => d.status === 'draft')) fail(409, 'pgr_draft_exists');
    const src = mine.find((d) => d.status === 'published');
    const d = { tenant_id: t, company_id: b.companyId, id: uid(), version: Math.max(0, ...mine.map((x) => x.version)) + 1, status: 'draft',
      responsible: src?.responsible ?? null, scope_note: src?.scope_note ?? null, created_by: me, created_at: now(), published_at: null, published_by: null };
    db.pgrDocs.push(d);
    if (src) for (const h of db.pgrHazards.filter((x) => x.pgr_id === src.id)) {
      const nh = { ...h, id: uid(), pgr_id: d.id }; db.pgrHazards.push(nh);
      for (const a of db.pgrActions.filter((x) => x.hazard_id === h.id && openA(x))) db.pgrActions.push({ ...a, id: uid(), hazard_id: nh.id });
    }
    log(t, me, 'pgr.new_version', d.id); return { id: d.id };
  }
  if ((m = M(/^\/pgr\/([^/]+)\/publish$/))) {
    const { me, t, r } = ten(...STAFF); const d = docOf(me, t, r, m[1]); draftOnly(d);
    if (!d.responsible?.trim()) fail(422, 'pgr_responsible_required');
    const hs = db.pgrHazards.filter((h) => h.pgr_id === d.id).map(hz);
    if (!hs.length) fail(422, 'pgr_empty');
    if (hs.some((h) => ['alto', 'critico'].includes(h.risk_level) && !db.pgrActions.some((a) => a.hazard_id === h.id && a.status !== 'cancelada'))) fail(422, 'pgr_action_required');
    for (const o of db.pgrDocs) if (o.tenant_id === t && o.company_id === d.company_id && o.status === 'published') o.status = 'superseded';
    Object.assign(d, { status: 'published', published_at: now(), published_by: me }); log(t, me, 'pgr.publish', d.id); return { ok: true };
  }
  if ((m = M(/^\/pgr\/([^/]+)\/hazards$/))) {
    const { me, t, r } = ten(...STAFF); const d = docOf(me, t, r, m[1]); draftOnly(d);
    const h = { tenant_id: t, pgr_id: d.id, id: uid(), ...hazardFields(b) }; db.pgrHazards.push(h); const x = hz(h);
    return { id: x.id, risk_score: x.risk_score, risk_level: x.risk_level };
  }
  if ((m = M(/^\/pgr\/hazards\/([^/]+)\/actions$/))) {
    const { me, t, r } = ten(...STAFF); const { h, d } = hazOf(me, t, r, m[1]); draftOnly(d);
    const a = { tenant_id: t, hazard_id: h.id, id: uid(), measure: b.measure, control_type: b.controlType, responsible: b.responsible ?? null,
      due_date: b.dueDate ?? null, status: 'planejada', completed_at: null, created_at: now() };
    db.pgrActions.push(a); return { id: a.id };
  }
  if ((m = M(/^\/pgr\/hazards\/([^/]+)$/))) {
    const { me, t, r } = ten(...STAFF); const { h, d } = hazOf(me, t, r, m[1]); draftOnly(d);
    if (method === 'DELETE') { db.pgrHazards = db.pgrHazards.filter((x) => x.id !== h.id); db.pgrActions = db.pgrActions.filter((a) => a.hazard_id !== h.id); return { ok: true }; }
    Object.assign(h, hazardFields(b)); const x = hz(h); return { id: x.id, risk_score: x.risk_score, risk_level: x.risk_level };
  }
  if ((m = M(/^\/pgr\/actions\/([^/]+)$/))) {
    const { me, t, r } = ten(...STAFF);
    const a = db.pgrActions.find((x) => x.tenant_id === t && x.id === m![1]) ?? fail(404, 'pgr_not_found');
    const { d } = hazOf(me, t, r, a.hazard_id);
    if (method === 'DELETE') { draftOnly(d); db.pgrActions = db.pgrActions.filter((x) => x.id !== a.id); return { ok: true }; }
    const content = ['measure', 'controlType', 'responsible', 'dueDate'].some((k) => k in b);
    if (d.status === 'superseded' || (d.status === 'published' && content)) fail(409, 'pgr_locked');
    if ('measure' in b) a.measure = b.measure; if ('controlType' in b) a.control_type = b.controlType;
    if ('responsible' in b) a.responsible = b.responsible; if ('dueDate' in b) a.due_date = b.dueDate;
    if (b.status) { a.status = b.status; a.completed_at = b.status === 'concluida' ? (a.completed_at ?? today()) : null; log(t, me, `pgr.action_${b.status}`, a.id); }
    return { ok: true };
  }
  if ((m = M(/^\/pgr\/([^/]+)$/))) {
    const { me, t, r } = method === 'GET' ? ten() : ten(...STAFF);
    const d = docOf(me, t, r, m[1]);
    if (method === 'DELETE') {
      draftOnly(d); const hs = new Set(db.pgrHazards.filter((h) => h.pgr_id === d.id).map((h) => h.id));
      db.pgrActions = db.pgrActions.filter((a) => !hs.has(a.hazard_id)); db.pgrHazards = db.pgrHazards.filter((h) => h.pgr_id !== d.id);
      db.pgrDocs = db.pgrDocs.filter((x) => x.id !== d.id); log(t, me, 'pgr.discard_draft', d.id); return { ok: true };
    }
    if (method === 'PATCH') { draftOnly(d); if (b.responsible != null) d.responsible = b.responsible; if (b.scopeNote != null) d.scope_note = b.scopeNote; return { ok: true }; }
    const c = db.companies.find((x) => x.id === d.company_id)!;
    const hs = db.pgrHazards.filter((h) => h.pgr_id === d.id).map(hz).sort((a, z) => z.risk_score - a.risk_score || a.sector.localeCompare(z.sector));
    const ids = new Set(hs.map((h) => h.id));
    return { ...d, company: c.name, cnpj: c.cnpj, published_by: db.users.find((u) => u.id === d.published_by)?.name ?? null, hazards: hs,
      actions: db.pgrActions.filter((a) => ids.has(a.hazard_id)).map(act).sort((a, z) => (a.due_date ?? '9').localeCompare(z.due_date ?? '9')) };
  }

  // ---- plataforma
  if (path === '/platform/tenants' && method === 'GET') {
    plat();
    return { items: db.tenants.map((t) => { const s = db.subs.find((x) => x.tenant_id === t.id); return { ...t, plan_name: db.plans.find((p) => p.id === s?.plan_id)?.name ?? null, subscription_status: s?.status ?? null, ...counts(t.id) }; }) };
  }
  if (path === '/platform/tenants' && method === 'POST') {
    const me = plat(); if (db.tenants.some((t) => t.slug === b.slug)) fail(409, 'conflict');
    const t = { id: uid(), slug: b.slug, name: b.name, status: 'onboarding', created_at: now() };
    db.tenants.push(t); db.subs.push({ tenant_id: t.id, plan_id: b.planId, status: 'trialing' });
    const i = { tenant_id: t.id, id: uid(), email: String(b.adminEmail).toLowerCase(), role: 'tenant_admin', company_ids: [], token: tok(), created_at: now(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), accepted_at: null, revoked_at: null };
    db.invites.push(i); log(null, me, 'platform.tenant.create', t.id); return { ...t, adminInvitePath: `#convite-${i.token}` };
  }
  if ((m = M(/^\/platform\/tenants\/([^/]+)$/))) {
    const me = plat(); const t = db.tenants.find((x) => x.id === m![1]) ?? fail(404, 'not_found'); const s = db.subs.find((x) => x.tenant_id === t.id)!;
    if (b.status) t.status = b.status; if (b.planId) s.plan_id = b.planId; if (b.subscriptionStatus) s.status = b.subscriptionStatus;
    log(null, me, 'platform.tenant.update', t.id); return { ok: true };
  }
  if (path === '/platform/plans' && method === 'GET') { plat(); return { items: db.plans.map((p) => ({ ...p, tenants: db.subs.filter((s) => s.plan_id === p.id).length })) }; }
  if (path === '/platform/plans' && method === 'POST') {
    const me = plat(); const p = { id: uid(), code: b.code, name: b.name, max_companies: b.maxCompanies, max_workers: b.maxWorkers, max_users: b.maxUsers, modules: b.modules };
    db.plans.push(p); log(null, me, 'platform.plan.create', p.id); return p;
  }
  if (path === '/platform/audit') {
    plat(); return { items: db.audit.filter((a) => a.tenant_id === null).map((a) => ({ ...a, actor: db.users.find((x) => x.id === a.actor_user_id)?.name ?? null })) };
  }
  fail(404, 'not_found');
}

export async function demoFetch(path: string, method: string, body: unknown, token: string | null, tenant: string | null) {
  await new Promise((r) => setTimeout(r, 120)); // simula a rede
  const [p, qs] = path.split('?');
  try {
    return { ok: true, status: 200, data: structuredClone(route(method, p, new URLSearchParams(qs), (body ?? {}) as R, token, tenant)) };
  } catch (e) {
    if (e instanceof E) return { ok: false, status: e.status, data: { error: e.code } };
    throw e;
  }
}
