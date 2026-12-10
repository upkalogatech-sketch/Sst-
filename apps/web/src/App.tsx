import { useEffect, useState } from 'react';
import { api, DEMO, hasToken, ROLE_LABEL, setToken, type Me, type Membership, type Role } from './api';
import { AcceptInvite, Login } from './pages/Auth';
import { Members } from './pages/Members';
import { PlatformAudit, PlatformPlans, PlatformTenants } from './pages/Platform';
import { Ppe } from './pages/Ppe';
import { Pgr } from './pages/Pgr';
import { Companies, Dashboard, Workers } from './pages/Tenant';

// ------------------------------------------------------------------ módulos
type ModuleId =
  | 'dashboard' | 'companies' | 'workers' | 'members' | 'epi'
  | 'units' | 'pgr' | 'medicine' | 'documents' | 'trainings' | 'esocial' | 'cipa' | 'inspections' | 'reports'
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
  { id: 'epi', label: 'EPI e estoque', icon: '🦺', ready: true, roles: ALL, section: 'SST' },
  { id: 'pgr', label: 'Riscos e PGR', icon: '⚠', ready: true, roles: ALL, section: 'SST' },
  { id: 'medicine', label: 'Medicina ocupacional', icon: '✚', ready: false, roles: STAFF, section: 'SST' },
  { id: 'trainings', label: 'Treinamentos', icon: '🎓', ready: false, roles: ALL, section: 'SST' },
  { id: 'documents', label: 'Documentos', icon: '📄', ready: false, roles: ALL, section: 'SST' },
  { id: 'cipa', label: 'CIPA', icon: '👥', ready: false, roles: STAFF, section: 'SST' },
  { id: 'inspections', label: 'Inspeções', icon: '🔍', ready: false, roles: STAFF, section: 'SST' },
  { id: 'esocial', label: 'eSocial SST', icon: '⇪', ready: false, roles: STAFF, section: 'Conformidade' },
  { id: 'reports', label: 'Relatórios', icon: '📊', ready: false, roles: ALL, section: 'Conformidade' },
  { id: 'members', label: 'Usuários e acessos', icon: '🔑', ready: true, roles: ['tenant_admin'], section: 'Administração' },
  { id: 'p-tenants', label: 'Consultorias', icon: '🏛', ready: true, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-plans', label: 'Planos e limites', icon: '💳', ready: true, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-billing', label: 'Cobrança', icon: '💰', ready: false, roles: ['platform'], section: 'Plataforma' },
  { id: 'p-audit', label: 'Auditoria', icon: '🛡', ready: true, roles: ['platform'], section: 'Plataforma' },
];

// ------------------------------------------------------------------ app
export default function App() {
  const readInvite = () => location.pathname.match(/^\/convite\/([A-Za-z0-9_-]{20,100})$/)?.[1]
    ?? location.hash.match(/^#convite-([a-z0-9]{20,100})$/)?.[1];
  const [invite, setInvite] = useState(readInvite);
  useEffect(() => {
    const on = () => { setInvite(readInvite()); setInviteDone(false); };
    addEventListener('hashchange', on); return () => removeEventListener('hashchange', on);
  }, []);
  const [me, setMe] = useState<Me | null>(null);
  const [authed, setAuthed] = useState(hasToken());
  const [inviteDone, setInviteDone] = useState(false);

  const [reloadMe, setReloadMe] = useState(0);
  useEffect(() => {
    if (!authed) return;
    api<Me>('/me').then(setMe).catch(() => { setToken(null); setAuthed(false); });
  }, [authed, reloadMe]);

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null); setMe(null); setAuthed(false);
  };

  const page = (() => {
  if (invite && !inviteDone)
    return <AcceptInvite token={invite} onDone={() => { history.replaceState(null, '', location.pathname.startsWith('/convite/') ? '/' : location.pathname); setInviteDone(true); setMe(null); setAuthed(hasToken()); setReloadMe((n) => n + 1); }} />;
  if (!authed) return <Login onLogin={() => setAuthed(true)} />;
  if (!me) return <div className="state" role="status">Carregando…</div>;
  return <Shell me={me} onLogout={logout} key={me.user.id + me.memberships.length} />;
  })();
  return DEMO ? <><DemoBanner />{page}</> : page;
}

function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      <strong>Demonstração.</strong> Dados fictícios guardados só nesta aba e apagados ao recarregar. Sem servidor:
      as regras de acesso são simuladas no navegador e não protegem nada.
    </div>
  );
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [tenant, setTenant] = useState<Membership | null>(me.memberships[0] ?? null);
  const [mode, setMode] = useState<'tenant' | 'platform' | 'none'>(
    me.memberships.length ? 'tenant' : me.user.is_platform_admin ? 'platform' : 'none');
  const [page, setPage] = useState<ModuleId>(mode === 'platform' ? 'p-tenants' : 'dashboard');
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'collapsed');
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => { localStorage.setItem('sidebar', collapsed ? 'collapsed' : 'open'); }, [collapsed]);

  if (mode === 'none') {
    return (
      <div className="login"><main className="card">
        <h1 className="page" style={{ fontSize: 20 }}>Sem acesso ativo</h1>
        <p className="sub">Sua conta não está vinculada a nenhuma consultoria ativa. Peça um novo convite ao administrador.</p>
        <button className="btn" onClick={onLogout}>Sair</button>
      </main></div>
    );
  }

  const roleKey: Role | 'platform' = mode === 'platform' ? 'platform' : tenant!.role;
  const mods = MODULES.filter((m) => m.roles.includes(roleKey));
  const current = mods.find((m) => m.id === page) ?? mods[0];
  const sections = [...new Set(mods.map((m) => m.section))];
  const go = (id: ModuleId) => { setPage(id); setMobileOpen(false); };

  return (
    <div className={`layout ${collapsed ? 'collapsed' : ''}`}>
      <a href="#conteudo" className="skip">Pular para o conteúdo</a>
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
      {mobileOpen && <div className="scrim" onClick={() => setMobileOpen(false)} />}

      <main>
        <header className="top">
          <button className="btn menu-btn" aria-label="Abrir menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}>☰</button>
          <button className="btn collapse-btn" aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? '»' : '«'}</button>
          <span className="ctx">{mode === 'platform' ? 'Administração da plataforma' : <>{tenant!.tenant_name} <span className="ctx-role">· {ROLE_LABEL[tenant!.role]}</span></>}</span>
          {(me.memberships.length > 1 || (me.memberships.length > 0 && me.user.is_platform_admin)) && (
            <label>
              <span className="sr-only">Trocar de consultoria</span>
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
        <article id="conteudo" tabIndex={-1}>
          {!current.ready ? <NotReady mod={current} />
            : mode === 'platform' ? <PlatformPage id={current.id} />
            : <TenantPage id={current.id} m={tenant!} me={me} key={`${tenant!.tenant_id}-${current.id}`} />}
        </article>
      </main>
    </div>
  );
}

function TenantPage({ id, m, me }: { id: ModuleId; m: Membership; me: Me }) {
  switch (id) {
    case 'dashboard': return <Dashboard m={m} />;
    case 'companies': return <Companies m={m} />;
    case 'workers': return <Workers m={m} />;
    case 'epi': return <Ppe m={m} />;
    case 'pgr': return <Pgr m={m} />;
    case 'members': return <Members m={m} me={me} />;
    default: return null;
  }
}

function PlatformPage({ id }: { id: ModuleId }) {
  switch (id) {
    case 'p-tenants': return <PlatformTenants />;
    case 'p-plans': return <PlatformPlans />;
    case 'p-audit': return <PlatformAudit />;
    default: return null;
  }
}

function NotReady({ mod }: { mod: Mod }) {
  return (
    <>
      <h1 className="page">{mod.label}</h1>
      <p className="sub">Módulo ainda não implementado.</p>
      <div className="card state">
        <p><strong>Em construção.</strong> Este módulo faz parte do roadmap e ainda não possui fluxo operacional, API nem dados.</p>
        {mod.id === 'esocial' && <p>A transmissão ao eSocial só será habilitada com certificado, procuração e validação XSD; nunca haverá sucesso simulado.</p>}
      </div>
    </>
  );
}
