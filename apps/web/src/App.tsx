import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, hasToken, setToken, type Company, type Me, type Membership, type Page, type Role, type Worker } from './api';

// ------------------------------------------------------------------ módulos
type ModuleId =
  | 'dashboard' | 'companies' | 'workers' | 'members'
  | 'units' | 'epi' | 'pgr' | 'medicine' | 'documents' | 'trainings' | 'esocial' | 'cipa' | 'inspections' | 'reports'
  | 'p-tenants' | 'p-plans' | 'p-billing' | 'p-audit';

type Mod = { id: ModuleId; label: string; icon: string; ready: boolean; roles: (Role | 'platform')[]; section: string };

const ALL: Role[] = ['tenant_admin', 'tenant_professional', 'client_admin', 'client_viewer'];
const STAFF: Role[] = ['tenant_admin', 'tenant_professional'];

// ready=false → aparece desabilitado com selo "Em breve". Nenhum botão finge funcionar.
const MODULES: Mod[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '▦', ready: true, roles: ALL, section: 'Visão geral' },
  { id: 'companies', label: 'Empresas clientes', icon: '🏢', ready: true, roles: ALL, section: 'Cadastros' },
  { id: 'units', label: 'Unidades', icon: '📍', ready: false, roles: ALL, section: 'Cadastros' },
  { id: 'workers', label: 'Funcionários', icon: '👷', ready: true, roles: ALL, section: 'Cadastros' },
  { id: 'epi', label: 'EPI e estoque', icon: '🦺', ready: false, roles: ALL, section: 'SST' },
  { id: 'pgr', label: 'Riscos e PGR', icon: '⚠', ready: false, roles: STAFF, section: 'SST' },
  { id: 'medicine', label: 'Medicina ocupacional', icon: '✚', ready: false, roles: STAFF, section: 'SST' },
  { id: 'trainings', label: 'Treinamentos', icon: '🎓', ready: false, roles: ALL, section: 'SST' },
  { id: 'documents', label: 'Documentos', icon: '📄', ready: false, roles: ALL, section: 'SST' },
  { id: 'cipa', label: 'CIPA', icon: '👥', ready: false, roles: STAFF, section: 'SST' },
  { id: 'inspections', label: 'Inspeções', icon: '🔍', ready: false, roles: STAFF, section: 'SST' },
  { id: 'esocial', label: 'eSocial SST', icon: '⇪', ready: false, roles: STAFF, section: 'Conformidade' },
  { id: 'reports', label: 'Relatórios', icon: '📊', ready: false, roles: ALL, section: 'Conformidade' },
  { id: 'members', label: 'Usuários e acessos', icon: '🔑', ready: true, roles: ['tenant_admin'], section: 'Administração' },
  { id: 'p-tenants', label: 'Consultorias', icon: '🏛', ready: false, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-plans', label: 'Planos e assinaturas', icon: '💳', ready: false, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-billing', label: 'Faturamento', icon: '💰', ready: false, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-audit', label: 'Auditoria', icon: '🛡', ready: false, roles: ['platform'], section: 'Plataforma' },
];

const ROLE_LABEL: Record<Role, string> = {
  tenant_admin: 'Administrador da consultoria', tenant_professional: 'Profissional SST',
  client_admin: 'Gestor da empresa cliente', client_viewer: 'Consulta (empresa cliente)',
};

// ------------------------------------------------------------------ app
export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [authed, setAuthed] = useState(hasToken());

  useEffect(() => {
    if (!authed) return;
    api<Me>('/me').then(setMe).catch(() => { setToken(null); setAuthed(false); });
  }, [authed]);

  if (!authed) return <Login onLogin={() => setAuthed(true)} />;
  if (!me) return <div className="state" role="status">Carregando…</div>;
  return <Shell me={me} onLogout={() => { setToken(null); setMe(null); setAuthed(false); }} />;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [err, setErr] = useState('');
  const login = async (email: string) => {
    setErr('');
    try {
      const { token } = await api<{ token: string }>('/auth/dev-login', { method: 'POST', body: { email } });
      setToken(token); onLogin();
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 404 ? 'Login de desenvolvimento desativado no servidor.' : 'Não foi possível entrar.');
    }
  };
  const demo = [
    ['ana@alfa.test', 'Ana — admin da Alfa Segurança'],
    ['bruno@beta.test', 'Bruno — admin da Beta Consultoria'],
    ['carla@metalurgica.test', 'Carla — cliente Metalúrgica (portal cliente)'],
    ['admin@prospecta.test', 'Superadmin da plataforma'],
  ];
  return (
    <div className="login">
      <main className="card">
        <div className="brand"><div className="logo">P</div><div><strong>Prospecta SST</strong><small style={{ color: 'var(--muted)' }}>Ambiente de desenvolvimento</small></div></div>
        <h1 className="page" style={{ fontSize: 20 }}>Entrar</h1>
        <p className="sub">Login de desenvolvimento com usuários fictícios. Será substituído por autenticação real (OIDC) antes de produção.</p>
        <div className="demo">
          {demo.map(([email, label]) => <button key={email} className="btn" onClick={() => login(email)}>{label}<br /><small style={{ color: 'var(--muted)' }}>{email}</small></button>)}
        </div>
        {err && <p className="state error" role="alert">{err}</p>}
      </main>
    </div>
  );
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [tenant, setTenant] = useState<Membership | null>(me.memberships[0] ?? null);
  const [mode, setMode] = useState<'tenant' | 'platform'>(me.memberships.length ? 'tenant' : 'platform');
  const [page, setPage] = useState<ModuleId>(mode === 'platform' ? 'p-tenants' : 'dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const roleKey: Role | 'platform' = mode === 'platform' ? 'platform' : tenant!.role;
  const mods = MODULES.filter((m) => m.roles.includes(roleKey));
  const current = mods.find((m) => m.id === page) ?? mods[0];
  const sections = [...new Set(mods.map((m) => m.section))];

  const go = (id: ModuleId) => { setPage(id); setMobileOpen(false); };

  return (
    <div className={`layout ${collapsed ? 'collapsed' : ''}`}>
      <aside className={mobileOpen ? 'open' : ''} aria-label="Navegação principal">
        <div className="brand">
          <div className="logo" aria-hidden>P</div>
          <div className="brand-text"><strong>Prospecta SST</strong><small>{mode === 'platform' ? 'Plataforma' : tenant?.tenant_name}</small></div>
        </div>
        <nav>
          {sections.map((s) => (
            <div key={s}>
              <div className="nav-section">{s}</div>
              {mods.filter((m) => m.section === s).map((m) => (
                <button key={m.id} disabled={!m.ready} aria-current={m.id === current.id ? 'page' : undefined}
                  title={m.ready ? m.label : `${m.label} — em breve`} onClick={() => go(m.id)}>
                  <span className="nav-icon" aria-hidden>{m.icon}</span>
                  <span className="nav-label">{m.label}</span>
                  {!m.ready && <span className="nav-tag">Em breve</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <main>
        <header className="top">
          <button className="btn menu-btn" aria-label="Abrir menu" onClick={() => setMobileOpen(!mobileOpen)}>☰</button>
          <button className="btn collapse-btn" aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? '»' : '«'}</button>
          <span className="ctx">{mode === 'platform' ? 'Administração da plataforma' : `${tenant!.tenant_name} · ${ROLE_LABEL[tenant!.role]}`}</span>
          {me.memberships.length > 0 && (
            <label>
              <span className="sr-only">Consultoria</span>
              <select value={mode === 'platform' ? '' : tenant!.tenant_id} onChange={(e) => {
                if (!e.target.value) { setMode('platform'); setPage('p-tenants'); return; }
                setTenant(me.memberships.find((m) => m.tenant_id === e.target.value)!); setMode('tenant'); setPage('dashboard');
              }}>
                {me.memberships.map((m) => <option key={m.tenant_id} value={m.tenant_id}>{m.tenant_name}</option>)}
                {me.user.is_platform_admin && <option value="">Plataforma (superadmin)</option>}
              </select>
            </label>
          )}
          <span className="user-name">{me.user.name}</span>
          <button className="btn" onClick={onLogout}>Sair</button>
        </header>
        <article>
          {mode === 'platform' || !current.ready
            ? <NotReady mod={current} />
            : <TenantPage id={current.id} m={tenant!} key={`${tenant!.tenant_id}-${current.id}`} />}
        </article>
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ páginas
function TenantPage({ id, m }: { id: ModuleId; m: Membership }) {
  if (id === 'dashboard') return <Dashboard m={m} />;
  if (id === 'companies') return <Companies m={m} />;
  if (id === 'workers') return <Workers m={m} />;
  if (id === 'members') return <Members m={m} />;
  return null;
}

function NotReady({ mod }: { mod: Mod }) {
  return (
    <>
      <h1 className="page">{mod.label}</h1>
      <p className="sub">Módulo ainda não implementado.</p>
      <div className="card state">
        <p><strong>Em construção.</strong> Este módulo faz parte do roadmap e ainda não possui fluxo operacional, API nem dados.</p>
        {mod.id === 'esocial' && <p>A transmissão ao eSocial só será habilitada com certificado, procuração e validação XSD; nunca haverá sucesso simulado.</p>}
        {mod.roles.includes('platform') && <p>O superadmin gerencia a plataforma, mas não tem acesso padrão aos dados das consultorias.</p>}
      </div>
    </>
  );
}

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const reload = useCallback(() => {
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn().then((data) => set({ data, loading: false }))
      .catch((e) => set({ loading: false, error: e instanceof ApiError && e.status === 403 ? 'Você não tem permissão para ver estes dados.' : 'Falha ao carregar. Tente novamente.' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { ...state, reload };
}

function Status({ loading, error, empty, reload, children }: { loading: boolean; error?: string; empty?: boolean; reload: () => void; children: ReactNode }) {
  if (loading) return <div role="status" aria-label="Carregando"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>;
  if (error) return <div className="state error" role="alert">{error}<br /><button className="btn" onClick={reload}>Tentar novamente</button></div>;
  if (empty) return <div className="state">Nenhum registro encontrado.</div>;
  return <>{children}</>;
}

function Dashboard({ m }: { m: Membership }) {
  const c = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const items = c.data?.items ?? [];
  const isClient = m.role.startsWith('client');
  return (
    <>
      <h1 className="page">Dashboard</h1>
      <p className="sub">{isClient ? 'Portal da sua empresa' : 'Gestão da carteira de empresas atendidas'}</p>
      <div className="banner"><h2>Gestão integrada de saúde e segurança</h2><p>EPI, documentos, treinamentos e conformidade em um só lugar.</p></div>
      <Status {...c}>
        <div className="grid">
          <Metric label={isClient ? 'Empresas autorizadas' : 'Empresas clientes'} value={items.length} />
          <Metric label="Funcionários ativos" value={items.reduce((s, x) => s + x.workers, 0)} />
          <Metric label="Cobertura de EPI" value="—" hint="Disponível com o módulo de EPI" />
          <Metric label="Pendências" value="—" hint="Disponível com documentos e treinamentos" />
        </div>
        <section className="card"><h3>Empresas</h3><CompanyTable items={items} /></section>
      </Status>
    </>
  );
}

function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <section className="card"><div className="metric-label">{label}</div><div className="metric">{value}</div>{hint && <small className="metric-label">{hint}</small>}</section>;
}

function CompanyTable({ items }: { items: Company[] }) {
  if (!items.length) return <div className="state">Nenhuma empresa cadastrada.</div>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Nome</th><th>CNPJ</th><th>Funcionários</th><th>Status</th></tr></thead>
      <tbody>{items.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.cnpj ?? '—'}</td><td>{c.workers}</td><td><span className="pill">{c.status === 'active' ? 'Ativa' : 'Inativa'}</span></td></tr>)}</tbody>
    </table></div>
  );
}

function Companies({ m }: { m: Membership }) {
  const c = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const [q, setQ] = useState('');
  const [showForm, setShowForm] = useState(false);
  const items = (c.data?.items ?? []).filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <h1 className="page">Empresas clientes</h1>
      <p className="sub">Organizações atendidas pela consultoria.</p>
      <div className="toolbar">
        <label><span className="sr-only">Buscar empresa</span><input placeholder="Buscar por nome…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {m.role === 'tenant_admin' && <button className="btn primary" onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancelar' : 'Nova empresa'}</button>}
      </div>
      {showForm && <NewCompany m={m} onDone={() => { setShowForm(false); c.reload(); }} />}
      <section className="card"><Status {...c}><CompanyTable items={items} /></Status></section>
    </>
  );
}

function NewCompany({ m, onDone }: { m: Membership; onDone: () => void }) {
  const [name, setName] = useState(''); const [cnpj, setCnpj] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const digits = cnpj.replace(/\D/g, '');
      await api('/companies', { tenant: m.tenant_id, method: 'POST', body: { name, ...(digits ? { cnpj: digits } : {}) } });
      onDone();
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 409 ? 'Já existe empresa com este CNPJ.' : 'Verifique os dados e tente novamente.');
    } finally { setBusy(false); }
  };
  return (
    <form className="card form" onSubmit={submit} style={{ marginBottom: 14 }}>
      <label>Razão social<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>CNPJ (opcional)<input inputMode="numeric" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" /></label>
      {err && <p className="state error" role="alert" style={{ padding: 0 }}>{err}</p>}
      <div><button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button></div>
    </form>
  );
}

function Workers({ m }: { m: Membership }) {
  const [page, setPage] = useState(1);
  const [companyId, setCompanyId] = useState('');
  const companies = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const w = useLoad(() => api<Page<Worker>>(`/workers?page=${page}&pageSize=10${companyId ? `&companyId=${companyId}` : ''}`, { tenant: m.tenant_id }), [m.tenant_id, page, companyId]);
  const pages = w.data ? Math.max(1, Math.ceil(w.data.total / w.data.pageSize)) : 1;
  return (
    <>
      <h1 className="page">Funcionários</h1>
      <p className="sub">Trabalhadores vinculados às empresas clientes.</p>
      <div className="toolbar">
        <label><span className="sr-only">Filtrar por empresa</span>
          <select value={companyId} onChange={(e) => { setCompanyId(e.target.value); setPage(1); }}>
            <option value="">Todas as empresas</option>
            {companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <section className="card">
        <Status {...w} empty={w.data?.items.length === 0}>
          <div className="table-wrap"><table>
            <thead><tr><th>Nome</th><th>Função</th><th>Empresa</th><th>Status</th></tr></thead>
            <tbody>{w.data?.items.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.job_title ?? '—'}</td><td>{x.company}</td>
              <td><span className={`pill ${x.status === 'active' ? '' : 'warn'}`}>{x.status === 'active' ? 'Ativo' : 'Desligado'}</span></td></tr>)}</tbody>
          </table></div>
          <div className="pager">
            <span>{w.data?.total} registro(s) · página {page} de {pages}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
              <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</button>
            </span>
          </div>
        </Status>
      </section>
    </>
  );
}

function Members({ m }: { m: Membership }) {
  const r = useLoad(() => api<{ items: { id: string; name: string; email: string; role: Role; status: string }[] }>('/members', { tenant: m.tenant_id }), [m.tenant_id]);
  return (
    <>
      <h1 className="page">Usuários e acessos</h1>
      <p className="sub">Memberships desta consultoria. Convites e revogação serão adicionados na etapa 3.</p>
      <section className="card"><Status {...r} empty={r.data?.items.length === 0}>
        <div className="table-wrap"><table>
          <thead><tr><th>Nome</th><th>E-mail</th><th>Papel</th><th>Status</th></tr></thead>
          <tbody>{r.data?.items.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{ROLE_LABEL[u.role]}</td><td><span className="pill">{u.status === 'active' ? 'Ativo' : u.status}</span></td></tr>)}</tbody>
        </table></div>
      </Status></section>
    </>
  );
}
