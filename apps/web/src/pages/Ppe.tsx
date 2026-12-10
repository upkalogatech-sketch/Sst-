// EPI e estoque: entregas (com assinatura), estoque por empresa e catálogo com CA.
import { useState } from 'react';
import { api, fmtDate, fmtDateTime, type Company, type Membership, type Page, type Worker } from '../api';
import { FormError, Modal, PageHead, Pager, SignaturePad, Status, Tabs, useLoad, useSubmit } from '../ui';

type Item = { id: string; name: string; ca_number: string; ca_valid_until: string; unit: string; ca_expired: boolean };
type Stock = { company_id: string; company: string; item_id: string; item: string; ca_number: string; ca_valid_until: string; ca_expired: boolean; quantity: number };
type Delivery = { id: string; delivered_at: string; quantity: number; returned_qty: number; ca_number: string; evidence_type: string;
  has_evidence: boolean; worker: string; item: string; company: string; delivered_by: string | null };

const EVIDENCE: Record<string, string> = { assinatura_digital: 'Assinatura digital', assinatura_fisica: 'Assinatura em papel', termo_aceite: 'Termo de aceite' };

export function Ppe({ m }: { m: Membership }) {
  const [tab, setTab] = useState<'deliveries' | 'stock' | 'catalog'>('deliveries');
  const [companyId, setCompanyId] = useState('');
  const companies = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const canOperate = m.role !== 'client_viewer';
  const canCatalog = m.role === 'tenant_admin' || m.role === 'tenant_professional';
  return (
    <>
      <PageHead title="EPI e estoque" sub="Entregas com histórico de CA e evidência, estoque por empresa e catálogo." />
      <div className="toolbar">
        <Tabs value={tab} onChange={setTab} items={[['deliveries', 'Entregas'], ['stock', 'Estoque'], ['catalog', 'Catálogo']]} />
        <label style={{ marginLeft: 'auto' }}><span className="sr-only">Empresa</span>
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Todas as empresas</option>
            {companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      {tab === 'deliveries' && <Deliveries m={m} companyId={companyId} canOperate={canOperate} />}
      {tab === 'stock' && <StockTab m={m} companyId={companyId} companies={companies.data?.items ?? []} canOperate={canOperate} />}
      {tab === 'catalog' && <Catalog m={m} canEdit={canCatalog} />}
      <p className="notice">Registrar entregas de EPI não gera evento S-2240 no eSocial. O S-2240 descreve a exposição a agentes nocivos e será tratado no módulo eSocial.</p>
    </>
  );
}

function Deliveries({ m, companyId, canOperate }: { m: Membership; companyId: string; canOperate: boolean }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [returning, setReturning] = useState<Delivery | null>(null);
  const qs = new URLSearchParams({ page: String(page), pageSize: '10', ...(companyId ? { companyId } : {}) });
  const d = useLoad(() => api<Page<Delivery>>(`/ppe/deliveries?${qs}`, { tenant: m.tenant_id }), [m.tenant_id, qs.toString()]);
  return (
    <section className="card">
      <div className="card-head"><h3>Entregas</h3>{canOperate && <button className="btn primary" onClick={() => setOpen(true)}>Registrar entrega</button>}</div>
      <Status {...d} empty={d.data?.items.length === 0} emptyText="Nenhuma entrega registrada.">
        <div className="table-wrap"><table>
          <thead><tr><th>Data</th><th>Trabalhador</th><th>EPI</th><th>CA</th><th>Qtd.</th><th>Evidência</th><th>Devolvido</th><th><span className="sr-only">Ações</span></th></tr></thead>
          <tbody>{d.data?.items.map((x) => (
            <tr key={x.id}>
              <td>{fmtDateTime(x.delivered_at)}</td><td>{x.worker}<br /><small className="metric-label">{x.company}</small></td>
              <td>{x.item}</td><td>{x.ca_number}</td><td>{x.quantity}</td>
              <td>{EVIDENCE[x.evidence_type]}{x.has_evidence && <span title="Hash da evidência registrado"> ✓</span>}</td>
              <td>{x.returned_qty ? `${x.returned_qty}` : '—'}</td>
              <td className="row-actions">{canOperate && x.returned_qty < x.quantity && <button className="btn small" onClick={() => setReturning(x)}>Devolução</button>}</td>
            </tr>))}</tbody>
        </table></div>
        {d.data && <Pager page={page} total={d.data.total} pageSize={d.data.pageSize} onPage={setPage} />}
      </Status>
      {open && <DeliveryModal m={m} companyId={companyId} onClose={() => setOpen(false)} onDone={() => { setOpen(false); d.reload(); }} />}
      {returning && <ReturnModal m={m} d={returning} onClose={() => setReturning(null)} onDone={() => { setReturning(null); d.reload(); }} />}
    </section>
  );
}

function DeliveryModal({ m, companyId, onClose, onDone }: { m: Membership; companyId: string; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const workers = useLoad(() => api<Page<Worker>>(`/workers?pageSize=20&${new URLSearchParams({ ...(companyId ? { companyId } : {}), ...(q ? { q } : {}) })}`, { tenant: m.tenant_id }), [q, companyId]);
  const [worker, setWorker] = useState<Worker | null>(null);
  const stock = useLoad(() => (worker ? api<{ items: Stock[] }>(`/ppe/stock?companyId=${worker.company_id}`, { tenant: m.tenant_id }) : Promise.resolve({ items: [] })), [worker?.company_id]);
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState(1);
  const [evType, setEvType] = useState('assinatura_digital');
  const [sig, setSig] = useState<string | null>(null);
  const s = useSubmit();
  const sel = stock.data?.items.find((x) => x.item_id === itemId);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/ppe/deliveries', { tenant: m.tenant_id, method: 'POST',
        body: { workerId: worker!.id, itemId, quantity: qty, evidenceType: evType, ...(evType === 'assinatura_digital' && sig ? { evidence: sig } : {}) } });
      onDone();
    });
  };
  return (
    <Modal title="Registrar entrega de EPI" onClose={onClose}>
      <form className="form wide" onSubmit={submit}>
        {!worker ? (
          <>
            <label>Trabalhador<input placeholder="Buscar por nome…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <div className="pick-list">
              {workers.data?.items.filter((w) => w.status === 'active').map((w) => (
                <button type="button" key={w.id} className="pick" onClick={() => setWorker(w)}>{w.name}<small>{w.company} · {w.job_title ?? 'sem função'}</small></button>
              ))}
              {workers.data?.items.length === 0 && <p className="sub">Nenhum trabalhador encontrado.</p>}
            </div>
          </>
        ) : (
          <>
            <div className="picked"><span><strong>{worker.name}</strong> · {worker.company}</span><button type="button" className="btn small" onClick={() => { setWorker(null); setItemId(''); }}>Trocar</button></div>
            <label>EPI<select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Selecione…</option>
              {stock.data?.items.map((x) => (
                <option key={x.item_id} value={x.item_id} disabled={x.ca_expired || x.quantity === 0}>
                  {x.item} — CA {x.ca_number} — {x.quantity} em estoque{x.ca_expired ? ' (CA VENCIDO)' : ''}
                </option>))}
            </select></label>
            {stock.data?.items.length === 0 && <p className="sub">Esta empresa ainda não tem EPI em estoque.</p>}
            {sel && <p className="sub">CA {sel.ca_number} válido até {fmtDate(sel.ca_valid_until)}.</p>}
            <label>Quantidade<input type="number" min={1} max={sel?.quantity ?? 1000} required value={qty} onChange={(e) => setQty(+e.target.value)} /></label>
            <label>Evidência<select value={evType} onChange={(e) => setEvType(e.target.value)}>
              {Object.entries(EVIDENCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            {evType === 'assinatura_digital' && <SignaturePad onChange={setSig} />}
            {evType === 'assinatura_fisica' && <p className="sub">Guarde a ficha assinada. O upload do arquivo ficará disponível quando o armazenamento de documentos for implementado.</p>}
          </>
        )}
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={s.busy || !worker || !itemId || (evType === 'assinatura_digital' && !sig)}>{s.busy ? 'Registrando…' : 'Registrar entrega'}</button></div>
      </form>
    </Modal>
  );
}

function ReturnModal({ m, d, onClose, onDone }: { m: Membership; d: Delivery; onClose: () => void; onDone: () => void }) {
  const max = d.quantity - d.returned_qty;
  const [qty, setQty] = useState(max);
  const [restock, setRestock] = useState(false);
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => { await api(`/ppe/deliveries/${d.id}/return`, { tenant: m.tenant_id, method: 'POST', body: { quantity: qty, restock } }); onDone(); });
  };
  return (
    <Modal title="Registrar devolução" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>{d.item} entregue a <strong>{d.worker}</strong> em {fmtDate(d.delivered_at)}.</p>
        <label>Quantidade devolvida<input type="number" min={1} max={max} value={qty} onChange={(e) => setQty(+e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} />Item em condições de uso: voltar ao estoque</label>
        <p className="sub">Se não marcar, a devolução é registrada como descarte.</p>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Registrar</button></div>
      </form>
    </Modal>
  );
}

function StockTab({ m, companyId, companies, canOperate }: { m: Membership; companyId: string; companies: Company[]; canOperate: boolean }) {
  const st = useLoad(() => api<{ items: Stock[] }>(`/ppe/stock${companyId ? `?companyId=${companyId}` : ''}`, { tenant: m.tenant_id }), [m.tenant_id, companyId]);
  const [open, setOpen] = useState(false);
  return (
    <section className="card">
      <div className="card-head"><h3>Estoque por empresa</h3>{canOperate && <button className="btn primary" onClick={() => setOpen(true)}>Entrada de estoque</button>}</div>
      <Status {...st} empty={st.data?.items.length === 0} emptyText="Nenhum EPI em estoque.">
        <div className="table-wrap"><table>
          <thead><tr><th>Empresa</th><th>EPI</th><th>CA</th><th>Validade do CA</th><th>Quantidade</th></tr></thead>
          <tbody>{st.data?.items.map((x) => (
            <tr key={x.company_id + x.item_id}><td>{x.company}</td><td>{x.item}</td><td>{x.ca_number}</td>
              <td>{x.ca_expired ? <span className="pill warn">Vencido em {fmtDate(x.ca_valid_until)}</span> : fmtDate(x.ca_valid_until)}</td>
              <td>{x.quantity < 10 && !x.ca_expired ? <span className="pill warn">{x.quantity}</span> : x.quantity}</td></tr>))}</tbody>
        </table></div>
      </Status>
      {open && <StockInModal m={m} companies={companies} companyId={companyId} onClose={() => setOpen(false)} onDone={() => { setOpen(false); st.reload(); }} />}
    </section>
  );
}

function StockInModal({ m, companies, companyId, onClose, onDone }: { m: Membership; companies: Company[]; companyId: string; onClose: () => void; onDone: () => void }) {
  const items = useLoad(() => api<{ items: Item[] }>('/ppe/items', { tenant: m.tenant_id }), [m.tenant_id]);
  const [company, setCompany] = useState(companyId || companies[0]?.id || '');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState(10);
  const [note, setNote] = useState('');
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => { await api('/ppe/stock/in', { tenant: m.tenant_id, method: 'POST', body: { companyId: company, itemId, quantity: qty, ...(note ? { note } : {}) } }); onDone(); });
  };
  return (
    <Modal title="Entrada de estoque" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Empresa<select value={company} onChange={(e) => setCompany(e.target.value)}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>EPI<select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">Selecione…</option>
          {items.data?.items.map((i) => <option key={i.id} value={i.id}>{i.name} — CA {i.ca_number}{i.ca_expired ? ' (vencido)' : ''}</option>)}
        </select></label>
        <label>Quantidade<input type="number" min={1} required value={qty} onChange={(e) => setQty(+e.target.value)} /></label>
        <label>Observação (opcional)<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: nota fiscal 1234" /></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy || !itemId}>Registrar entrada</button></div>
      </form>
    </Modal>
  );
}

function Catalog({ m, canEdit }: { m: Membership; canEdit: boolean }) {
  const it = useLoad(() => api<{ items: Item[] }>('/ppe/items', { tenant: m.tenant_id }), [m.tenant_id]);
  const [open, setOpen] = useState(false);
  return (
    <section className="card">
      <div className="card-head"><h3>Catálogo de EPI</h3>{canEdit && <button className="btn primary" onClick={() => setOpen(true)}>Novo EPI</button>}</div>
      <Status {...it} empty={it.data?.items.length === 0} emptyText="Nenhum EPI cadastrado.">
        <div className="table-wrap"><table>
          <thead><tr><th>Nome</th><th>CA</th><th>Validade do CA</th><th>Unidade</th></tr></thead>
          <tbody>{it.data?.items.map((i) => (
            <tr key={i.id}><td>{i.name}</td><td>{i.ca_number}</td>
              <td>{i.ca_expired ? <span className="pill warn">Vencido em {fmtDate(i.ca_valid_until)}</span> : fmtDate(i.ca_valid_until)}</td><td>{i.unit}</td></tr>))}</tbody>
        </table></div>
      </Status>
      {open && <ItemModal m={m} onClose={() => setOpen(false)} onDone={() => { setOpen(false); it.reload(); }} />}
    </section>
  );
}

function ItemModal({ m, onClose, onDone }: { m: Membership; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(''); const [ca, setCa] = useState(''); const [valid, setValid] = useState(''); const [unit, setUnit] = useState('un');
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => { await api('/ppe/items', { tenant: m.tenant_id, method: 'POST', body: { name, caNumber: ca, caValidUntil: valid, unit } }); onDone(); });
  };
  return (
    <Modal title="Novo EPI" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>Nome<input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Luva nitrílica" /></label>
        <label>Número do CA<input required inputMode="numeric" pattern="\d{1,7}" value={ca} onChange={(e) => setCa(e.target.value)} /></label>
        <label>CA válido até<input type="date" required value={valid} onChange={(e) => setValid(e.target.value)} /></label>
        <label>Unidade<input value={unit} maxLength={10} onChange={(e) => setUnit(e.target.value)} /></label>
        <p className="sub">Confira número e validade do CA na consulta oficial do Ministério do Trabalho. A consulta automática ainda não está integrada.</p>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}
