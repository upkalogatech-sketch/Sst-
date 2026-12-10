// Painel do superadmin: consultorias, planos e auditoria.
// Mostra só cadastro e contagens; nunca dados internos das consultorias.
import { useEffect, useState } from 'react';
import { api, DEMO, inviteUrl, fmtDate, fmtDateTime } from '../api';
import { FormError, Metric, Modal, PageHead, Status, useLoad, useSubmit } from '../ui';
import { STATUS_SUB } from './Tenant';

type TenantRow = { id: string; name: string; slug: string; status: string; created_at: string; plan_name: string | null;
  subscription_status: string | null; companies: number; workers: number; users: number };
type Plan = { id: string; code: string; name: string; max_companies: number | null; max_workers: number | null; max_users: number | null; modules: string[]; tenants: number };

const TENANT_STATUS: Record<string, [string, string]> = {
  onboarding: ['Em implantação', 'info'], active: ['Ativa', ''], suspended: ['Suspensa', 'warn'], closed: ['Encerrada', 'warn'],
};
const MODULES: [string, string][] = [['epi', 'EPI'], ['documentos', 'Documentos'], ['pgr', 'PGR'], ['medicina', 'Medicina'],
  ['treinamentos', 'Treinamentos'], ['esocial', 'eSocial'], ['cipa', 'CIPA'], ['inspecoes', 'Inspeções']];
const lim = (n: number | null) => (n == null ? 'Ilimitado' : n);

export function PlatformTenants() {
  const t = useLoad(() => api<{ items: TenantRow[] }>('/platform/tenants'), []);
  const plans = useLoad(() => api<{ items: Plan[] }>('/platform/plans'), []);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TenantRow | null>(null);
  const rows = t.data?.items ?? [];
  return (
    <>
      <PageHead title="Consultorias" sub="Consultorias que contratam a plataforma. Você vê cadastro e volume, não os dados internos delas."
        actions={<button className="btn primary" onClick={() => setOpen(true)}>Nova consultoria</button>} />
      <div className="grid">
        <Metric label="Consultorias ativas" value={rows.filter((r) => r.status === 'active').length} />
        <Metric label="Em implantação" value={rows.filter((r) => r.status === 'onboarding').length} />
        <Metric label="Empresas atendidas" value={rows.reduce((s, r) => s + r.companies, 0)} />
        <Metric label="Trabalhadores ativos" value={rows.reduce((s, r) => s + r.workers, 0)} />
      </div>
      <section className="card"><Status {...t} empty={!rows.length}>
        <div className="table-wrap"><table>
          <thead><tr><th>Consultoria</th><th>Plano</th><th>Assinatura</th><th>Empresas</th><th>Trabalhadores</th><th>Usuários</th><th>Status</th><th><span className="sr-only">Ações</span></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td>{r.name}<br /><small className="metric-label">{r.slug} · desde {fmtDate(r.created_at)}</small></td>
              <td>{r.plan_name ?? '—'}</td><td>{r.subscription_status ? STATUS_SUB[r.subscription_status] : '—'}</td>
              <td>{r.companies}</td><td>{r.workers}</td><td>{r.users}</td>
              <td><span className={`pill ${TENANT_STATUS[r.status][1]}`}>{TENANT_STATUS[r.status][0]}</span></td>
              <td className="row-actions"><button className="btn small" onClick={() => setEditing(r)}>Gerenciar</button></td></tr>))}</tbody>
        </table></div>
      </Status></section>
      {open && <NewTenant plans={plans.data?.items ?? []} onClose={() => { setOpen(false); t.reload(); }} />}
      {editing && <EditTenant row={editing} plans={plans.data?.items ?? []} onClose={() => setEditing(null)} onDone={() => { setEditing(null); t.reload(); }} />}
    </>
  );
}

function NewTenant({ plans, onClose }: { plans: Plan[]; onClose: () => void }) {
  const [name, setName] = useState(''); const [slug, setSlug] = useState(''); const [planId, setPlanId] = useState(plans[0]?.id ?? '');
  const [adminEmail, setAdminEmail] = useState(''); const [link, setLink] = useState('');
  // Os planos podem chegar depois de o modal abrir: escolhe o primeiro assim que chegarem.
  useEffect(() => { if (!planId && plans[0]) setPlanId(plans[0].id); }, [plans, planId]);
  const s = useSubmit();
  const autoSlug = (v: string) => v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 63);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const r = await api<{ adminInvitePath: string }>('/platform/tenants', { method: 'POST', body: { name, slug, planId, adminEmail } });
      setLink(inviteUrl(r.adminInvitePath));
    });
  };
  return (
    <Modal title="Nova consultoria" onClose={onClose}>
      {link ? (
        <div className="form">
          <p>Consultoria criada em <strong>implantação</strong>, com assinatura em teste. Envie este link para <strong>{adminEmail}</strong>, que será o administrador:</p>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link do convite do administrador" />
          <p className="sub">O link vale 7 dias e não será exibido de novo.</p>
          <div className="form-actions"><button className="btn" onClick={() => navigator.clipboard.writeText(link)}>Copiar link</button>{DEMO && <button className="btn" onClick={() => { location.hash = link.split('#')[1]; }}>Abrir convite aqui</button>}
            <button className="btn primary" onClick={onClose}>Concluir</button></div>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <label>Nome da consultoria<input required minLength={2} value={name} onChange={(e) => { setName(e.target.value); setSlug(autoSlug(e.target.value)); }} /></label>
          <label>Identificador<input required pattern="[a-z0-9\-]{3,63}" value={slug} onChange={(e) => setSlug(e.target.value)} /><small className="metric-label">Letras minúsculas, números e hífen.</small></label>
          <label>Plano<select required value={planId} onChange={(e) => setPlanId(e.target.value)}>{!plans.length && <option value="">Carregando…</option>}{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>E-mail do administrador<input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></label>
          <FormError msg={s.error} />
          <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Criar e gerar convite</button></div>
        </form>
      )}
    </Modal>
  );
}

function EditTenant({ row, plans, onClose, onDone }: { row: TenantRow; plans: Plan[]; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState(row.status);
  const [planId, setPlanId] = useState(plans.find((p) => p.name === row.plan_name)?.id ?? '');
  const [sub, setSub] = useState(row.subscription_status ?? 'trialing');
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => { await api(`/platform/tenants/${row.id}`, { method: 'PATCH', body: { status, subscriptionStatus: sub, ...(planId ? { planId } : {}) } }); onDone(); });
  };
  return (
    <Modal title={row.name} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Status da consultoria<select value={status} onChange={(e) => setStatus(e.target.value)}>
          {Object.entries(TENANT_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          <small className="metric-label">Suspensa ou encerrada: ninguém da consultoria consegue entrar.</small></label>
        <label>Plano<select value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Assinatura<select value={sub} onChange={(e) => setSub(e.target.value)}>
          {Object.entries(STATUS_SUB).filter(([k]) => k !== 'canceled').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <small className="metric-label">Suspensa: bloqueia novos cadastros, mas mantém leitura e exportação.</small></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}

export function PlatformPlans() {
  const p = useLoad(() => api<{ items: Plan[] }>('/platform/plans'), []);
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHead title="Planos e limites" sub="Limites verificados pelo servidor, inclusive sob acessos simultâneos. Preços serão definidos com o provedor de cobrança."
        actions={<button className="btn primary" onClick={() => setOpen(true)}>Novo plano</button>} />
      <section className="card"><Status {...p} empty={p.data?.items.length === 0}>
        <div className="table-wrap"><table>
          <thead><tr><th>Plano</th><th>Empresas</th><th>Trabalhadores</th><th>Usuários</th><th>Módulos</th><th>Consultorias</th></tr></thead>
          <tbody>{p.data?.items.map((x) => (
            <tr key={x.id}><td>{x.name}<br /><small className="metric-label">{x.code}</small></td><td>{lim(x.max_companies)}</td><td>{lim(x.max_workers)}</td><td>{lim(x.max_users)}</td>
              <td>{x.modules.map((mo) => MODULES.find(([k]) => k === mo)?.[1] ?? mo).join(', ')}</td><td>{x.tenants}</td></tr>))}</tbody>
        </table></div>
      </Status></section>
      {open && <NewPlan onClose={() => setOpen(false)} onDone={() => { setOpen(false); p.reload(); }} />}
    </>
  );
}

function NewPlan({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState(''); const [name, setName] = useState('');
  const [lims, setLims] = useState({ maxCompanies: '', maxWorkers: '', maxUsers: '' });
  const [mods, setMods] = useState<string[]>(['epi']);
  const s = useSubmit();
  const num = (v: string) => (v === '' ? null : Number(v));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/platform/plans', { method: 'POST', body: { code, name, maxCompanies: num(lims.maxCompanies), maxWorkers: num(lims.maxWorkers), maxUsers: num(lims.maxUsers), modules: mods } });
      onDone();
    });
  };
  return (
    <Modal title="Novo plano" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Nome<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Código<input required pattern="[a-z0-9\-]{2,40}" value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <div className="form-row">
          {([['maxCompanies', 'Empresas'], ['maxWorkers', 'Trabalhadores'], ['maxUsers', 'Usuários']] as const).map(([k, l]) => (
            <label key={k}>{l}<input type="number" min={0} placeholder="Ilimitado" value={lims[k]} onChange={(e) => setLims({ ...lims, [k]: e.target.value })} /></label>))}
        </div>
        <fieldset className="checks"><legend>Módulos incluídos</legend>
          {MODULES.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={mods.includes(k)} onChange={(e) => setMods(e.target.checked ? [...mods, k] : mods.filter((x) => x !== k))} />{l}</label>)}
        </fieldset>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Criar plano</button></div>
      </form>
    </Modal>
  );
}

type AuditRow = { id: number; action: string; entity: string; entity_id: string | null; created_at: string; actor: string | null };
const ACTION: Record<string, string> = {
  'platform.tenant.create': 'Consultoria criada', 'platform.tenant.update': 'Consultoria alterada', 'platform.plan.create': 'Plano criado',
};

export function PlatformAudit() {
  const a = useLoad(() => api<{ items: AuditRow[] }>('/platform/audit'), []);
  return (
    <>
      <PageHead title="Auditoria da plataforma" sub="Ações administrativas do superadmin (últimos 200 registros)." />
      <section className="card"><Status {...a} empty={a.data?.items.length === 0}>
        <div className="table-wrap"><table>
          <thead><tr><th>Quando</th><th>Ação</th><th>Quem</th><th>Registro</th></tr></thead>
          <tbody>{a.data?.items.map((x) => (
            <tr key={x.id}><td>{fmtDateTime(x.created_at)}</td><td>{ACTION[x.action] ?? x.action}</td><td>{x.actor ?? '—'}</td><td><code>{x.entity_id?.slice(0, 8) ?? '—'}</code></td></tr>))}</tbody>
        </table></div>
      </Status></section>
    </>
  );
}
