// Páginas da consultoria / portal cliente: dashboard, empresas, funcionários.
import { useState } from 'react';
import { api, type Company, type Membership, type Page, type Worker } from '../api';
import { FormError, Metric, Modal, PageHead, Pager, Status, useLoad, useSubmit } from '../ui';

type Usage = { plan_name: string; subscription_status: string; companies: number; max_companies: number | null;
  workers: number; max_workers: number | null; users: number; max_users: number | null };

const ofLimit = (n: number, max: number | null) => (max == null ? `${n}` : `${n} / ${max}`);

export function Dashboard({ m }: { m: Membership }) {
  const c = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const stock = useLoad(() => api<{ items: { quantity: number; ca_expired: boolean }[] }>('/ppe/stock', { tenant: m.tenant_id }), [m.tenant_id]);
  const usage = useLoad(() => (m.role === 'tenant_admin' ? api<Usage>('/usage', { tenant: m.tenant_id }) : Promise.resolve(null)), [m.tenant_id]);
  const items = c.data?.items ?? [];
  const isClient = m.role.startsWith('client');
  const expired = stock.data?.items.filter((s) => s.ca_expired && s.quantity > 0).length ?? 0;
  const low = stock.data?.items.filter((s) => !s.ca_expired && s.quantity < 10).length ?? 0;
  const u = usage.data;
  return (
    <>
      <PageHead title="Dashboard" sub={isClient ? 'Portal da sua empresa' : 'Gestão da carteira de empresas atendidas'} />
      <div className="banner"><h2>Gestão integrada de saúde e segurança</h2><p>EPI, documentos, treinamentos e conformidade em um só lugar.</p></div>
      <Status {...c}>
        <div className="grid">
          <Metric label={isClient ? 'Empresas autorizadas' : 'Empresas clientes'} value={u ? ofLimit(u.companies, u.max_companies) : items.length} />
          <Metric label="Funcionários ativos" value={u ? ofLimit(u.workers, u.max_workers) : items.reduce((s, x) => s + x.workers, 0)} />
          <Metric label="EPIs com CA vencido em estoque" value={stock.loading ? '…' : expired} hint={expired ? 'Bloqueados para entrega' : undefined} />
          <Metric label="EPIs com estoque baixo" value={stock.loading ? '…' : low} hint="Menos de 10 unidades" />
        </div>
        {u && (
          <p className="plan-line">Plano <strong>{u.plan_name}</strong> · assinatura {STATUS_SUB[u.subscription_status] ?? u.subscription_status} · usuários {ofLimit(u.users, u.max_users)}</p>
        )}
        <section className="card"><h3>Empresas</h3><CompanyTable items={items} /></section>
      </Status>
    </>
  );
}

export const STATUS_SUB: Record<string, string> = {
  trialing: 'em teste', active: 'ativa', past_due: 'em atraso', suspended: 'suspensa', canceled: 'cancelada',
};

function CompanyTable({ items }: { items: Company[] }) {
  if (!items.length) return <div className="state">Nenhuma empresa cadastrada.</div>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Nome</th><th>CNPJ</th><th>Funcionários</th><th>Status</th></tr></thead>
      <tbody>{items.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.cnpj ?? '—'}</td><td>{c.workers}</td><td><span className="pill">{c.status === 'active' ? 'Ativa' : 'Inativa'}</span></td></tr>)}</tbody>
    </table></div>
  );
}

export function Companies({ m }: { m: Membership }) {
  const c = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const items = (c.data?.items ?? []).filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title="Empresas clientes" sub="Organizações atendidas pela consultoria."
        actions={m.role === 'tenant_admin' && <button className="btn primary" onClick={() => setOpen(true)}>Nova empresa</button>} />
      <div className="toolbar">
        <label><span className="sr-only">Buscar empresa</span><input placeholder="Buscar por nome…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      <section className="card"><Status {...c}><CompanyTable items={items} /></Status></section>
      {open && <NewCompany m={m} onClose={() => setOpen(false)} onDone={() => { setOpen(false); c.reload(); }} />}
    </>
  );
}

function NewCompany({ m, onClose, onDone }: { m: Membership; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(''); const [cnpj, setCnpj] = useState('');
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const digits = cnpj.replace(/\D/g, '');
      await api('/companies', { tenant: m.tenant_id, method: 'POST', body: { name, ...(digits ? { cnpj: digits } : {}) } });
      onDone();
    });
  };
  return (
    <Modal title="Nova empresa cliente" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Razão social<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>CNPJ (opcional)<input inputMode="numeric" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" /></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>{s.busy ? 'Salvando…' : 'Salvar'}</button></div>
      </form>
    </Modal>
  );
}

export function Workers({ m }: { m: Membership }) {
  const [page, setPage] = useState(1);
  const [companyId, setCompanyId] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const companies = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const qs = new URLSearchParams({ page: String(page), pageSize: '10', ...(companyId ? { companyId } : {}), ...(q ? { q } : {}) });
  const w = useLoad(() => api<Page<Worker>>(`/workers?${qs}`, { tenant: m.tenant_id }), [m.tenant_id, qs.toString()]);
  const canWrite = m.role !== 'client_viewer';
  return (
    <>
      <PageHead title="Funcionários" sub="Trabalhadores vinculados às empresas clientes."
        actions={canWrite && <button className="btn primary" onClick={() => setOpen(true)}>Novo funcionário</button>} />
      <div className="toolbar">
        <label><span className="sr-only">Buscar funcionário</span><input placeholder="Buscar por nome…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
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
          {w.data && <Pager page={page} total={w.data.total} pageSize={w.data.pageSize} onPage={setPage} />}
        </Status>
      </section>
      {open && <NewWorker m={m} companies={companies.data?.items ?? []} onClose={() => setOpen(false)} onDone={() => { setOpen(false); w.reload(); }} />}
    </>
  );
}

function NewWorker({ m, companies, onClose, onDone }: { m: Membership; companies: Company[]; onClose: () => void; onDone: () => void }) {
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const [name, setName] = useState(''); const [jobTitle, setJobTitle] = useState('');
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/workers', { tenant: m.tenant_id, method: 'POST', body: { companyId, name, ...(jobTitle ? { jobTitle } : {}) } });
      onDone();
    });
  };
  return (
    <Modal title="Novo funcionário" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Empresa<select required value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Nome completo<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Função (opcional)<input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} /></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy || !companyId}>{s.busy ? 'Salvando…' : 'Salvar'}</button></div>
      </form>
    </Modal>
  );
}
