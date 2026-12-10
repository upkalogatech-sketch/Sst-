// Riscos e PGR (NR-1): inventário de riscos por empresa, incluindo fatores
// psicossociais, matriz probabilidade x severidade e plano de ação.
// Regras (rascunho único, publicação imutável, versões) são do banco; aqui a
// tela só esconde o que o papel ou o status não permitem.
import { useEffect, useMemo, useState } from 'react';
import { api, fmtDate, fmtDateTime, type Company, type Membership } from '../api';
import { FormError, Modal, PageHead, Status, Tabs, useLoad, useSubmit } from '../ui';

type DocRow = { id: string; company_id: string; company: string; version: number; status: DocStatus; responsible: string | null;
  created_at: string; published_at: string | null; hazards: number; high_risks: number; psychosocial: number; open_actions: number; overdue_actions: number };
type DocStatus = 'draft' | 'published' | 'superseded';
type Hazard = { id: string; sector: string; activity: string | null; category: Category; hazard: string; source: string | null;
  possible_damage: string; exposed_count: number | null; existing_controls: string | null; assessment_method: string | null;
  probability: number; severity: number; risk_score: number; risk_level: Level };
type Action = { id: string; hazard_id: string; measure: string; control_type: Control; responsible: string | null;
  due_date: string | null; status: ActionStatus; completed_at: string | null; overdue: boolean };
type Doc = { id: string; company_id: string; company: string; cnpj: string | null; version: number; status: DocStatus;
  responsible: string | null; scope_note: string | null; created_at: string; published_at: string | null; published_by: string | null;
  hazards: Hazard[]; actions: Action[] };
type Category = 'fisico' | 'quimico' | 'biologico' | 'ergonomico' | 'acidente' | 'psicossocial';
type Level = 'baixo' | 'moderado' | 'alto' | 'critico';
type Control = 'eliminacao' | 'substituicao' | 'engenharia' | 'administrativa' | 'epi';
type ActionStatus = 'planejada' | 'em_andamento' | 'concluida' | 'cancelada';

export const CATEGORY: Record<Category, string> = {
  fisico: 'Físico', quimico: 'Químico', biologico: 'Biológico', ergonomico: 'Ergonômico',
  acidente: 'Acidente / mecânico', psicossocial: 'Psicossocial',
};
const LEVEL: Record<Level, string> = { baixo: 'Baixo', moderado: 'Moderado', alto: 'Alto', critico: 'Crítico' };
const LEVEL_PILL: Record<Level, string> = { baixo: 'pill', moderado: 'pill info', alto: 'pill warn', critico: 'pill danger' };
// Ordem da hierarquia de controle (NR-1, 1.5.5.1.2).
const CONTROL: Record<Control, string> = {
  eliminacao: 'Eliminação', substituicao: 'Substituição', engenharia: 'Controle de engenharia',
  administrativa: 'Medida administrativa / organizacional', epi: 'EPI',
};
const ACTION_STATUS: Record<ActionStatus, string> = { planejada: 'Planejada', em_andamento: 'Em andamento', concluida: 'Concluída', cancelada: 'Cancelada' };
const DOC_STATUS: Record<DocStatus, [string, string]> = {
  draft: ['Rascunho', 'pill warn'], published: ['Vigente', 'pill'], superseded: ['Substituída', 'pill info'],
};
const PROB = ['', 'Rara', 'Improvável', 'Possível', 'Provável', 'Quase certa'];
const SEV = ['', 'Insignificante', 'Leve', 'Moderada', 'Grave', 'Gravíssima'];
const levelOf = (p: number, s: number): Level => { const x = p * s; return x <= 4 ? 'baixo' : x <= 9 ? 'moderado' : x <= 16 ? 'alto' : 'critico'; };

// Sugestões editáveis de fatores psicossociais relacionados ao trabalho.
// Servem de ponto de partida; a identificação deve vir da avaliação na empresa.
export const PSYCHOSOCIAL_FACTORS = [
  'Metas excessivas ou inatingíveis', 'Sobrecarga de trabalho', 'Jornadas extensas ou sem pausas adequadas',
  'Baixa autonomia ou pouco controle sobre o próprio trabalho', 'Falta de clareza de papéis e responsabilidades',
  'Assédio moral', 'Assédio sexual', 'Conflitos interpessoais', 'Falta de apoio da liderança ou dos colegas',
  'Falta de reconhecimento', 'Insegurança no emprego ou mudanças mal comunicadas', 'Trabalho isolado ou remoto sem suporte',
  'Exposição a violência ou situações traumáticas (atendimento ao público)', 'Comunicação deficiente',
  'Trabalho monótono ou subcarga',
];

export function Pgr({ m }: { m: Membership }) {
  const staff = m.role === 'tenant_admin' || m.role === 'tenant_professional';
  const companies = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const [companyId, setCompanyId] = useState('');
  const [docId, setDocId] = useState<string | null>(null);
  useEffect(() => { if (!companyId && companies.data?.items[0]) setCompanyId(companies.data.items[0].id); }, [companies.data, companyId]);
  useEffect(() => setDocId(null), [companyId]);
  return (
    <>
      <PageHead title="Riscos e PGR" sub="Inventário de riscos ocupacionais e psicossociais, matriz de risco e plano de ação, conforme a NR-1." />
      <div className="toolbar no-print">
        <label><span className="sr-only">Empresa</span>
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={!companies.data}>
            {companies.data?.items.length === 0 && <option value="">Nenhuma empresa</option>}
            {companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      {companyId && (docId
        ? <DocView m={m} id={docId} staff={staff} onBack={() => setDocId(null)} onOpen={setDocId} />
        : <Versions m={m} companyId={companyId} staff={staff} onOpen={setDocId} />)}
    </>
  );
}

function Versions({ m, companyId, staff, onOpen }: { m: Membership; companyId: string; staff: boolean; onOpen: (id: string) => void }) {
  const list = useLoad(() => api<{ items: DocRow[] }>(`/pgr?companyId=${companyId}`, { tenant: m.tenant_id }), [m.tenant_id, companyId]);
  const s = useSubmit();
  const draft = list.data?.items.find((d) => d.status === 'draft');
  const create = () => s.run(async () => {
    const r = await api<{ id: string }>('/pgr', { tenant: m.tenant_id, method: 'POST', body: { companyId } });
    onOpen(r.id);
  });
  return (
    <section className="card">
      <div className="card-head">
        <h3>Versões do PGR</h3>
        {staff && (draft
          ? <button className="btn primary" onClick={() => onOpen(draft.id)}>Continuar rascunho</button>
          : <button className="btn primary" disabled={s.busy || !list.data} onClick={create}>
              {list.data?.items.length ? 'Iniciar revisão (nova versão)' : 'Iniciar PGR'}</button>)}
      </div>
      <FormError msg={s.error} />
      <Status {...list} empty={list.data?.items.length === 0}
        emptyText={staff ? 'Esta empresa ainda não tem PGR. Inicie o inventário de riscos.' : 'Ainda não há PGR publicado para esta empresa.'}>
        <div className="table-wrap"><table>
          <thead><tr><th>Versão</th><th>Situação</th><th>Responsável técnico</th><th>Riscos</th><th>Altos/críticos</th><th>Psicossociais</th><th>Ações abertas</th><th>Publicado em</th><th><span className="sr-only">Abrir</span></th></tr></thead>
          <tbody>{list.data?.items.map((d) => (
            <tr key={d.id}>
              <td>v{d.version}</td><td><span className={DOC_STATUS[d.status][1]}>{DOC_STATUS[d.status][0]}</span></td>
              <td>{d.responsible || '—'}</td><td>{d.hazards}</td><td>{d.high_risks}</td><td>{d.psychosocial}</td>
              <td>{d.open_actions}{d.overdue_actions > 0 && <span className="pill danger" style={{ marginLeft: 6 }}>{d.overdue_actions} atrasada(s)</span>}</td>
              <td>{d.published_at ? fmtDate(d.published_at) : '—'}</td>
              <td className="row-actions"><button className="btn small" onClick={() => onOpen(d.id)}>Abrir</button></td>
            </tr>))}</tbody>
        </table></div>
      </Status>
    </section>
  );
}

function DocView({ m, id, staff, onBack, onOpen }: { m: Membership; id: string; staff: boolean; onBack: () => void; onOpen: (id: string) => void }) {
  const d = useLoad(() => api<Doc>(`/pgr/${id}`, { tenant: m.tenant_id }), [m.tenant_id, id]);
  const [tab, setTab] = useState<'inventory' | 'matrix' | 'plan'>('inventory');
  const [cat, setCat] = useState<Category | ''>('');
  const [editHazard, setEditHazard] = useState<Hazard | 'new' | null>(null);
  const [editAction, setEditAction] = useState<{ hazard: Hazard; action?: Action } | null>(null);
  const [header, setHeader] = useState(false);
  const [confirm, setConfirm] = useState<'publish' | 'discard' | null>(null);
  const s = useSubmit();
  const doc = d.data;
  const draft = doc?.status === 'draft';
  const canEdit = staff && draft;
  const hazards = useMemo(() => (doc?.hazards ?? []).filter((h) => !cat || h.category === cat), [doc, cat]);
  const actionsOf = (h: string) => doc?.actions.filter((a) => a.hazard_id === h) ?? [];
  const del = (path: string) => s.run(async () => { await api(path, { tenant: m.tenant_id, method: 'DELETE' }); d.reload(); });
  const newVersion = () => s.run(async () => {
    const r = await api<{ id: string }>('/pgr', { tenant: m.tenant_id, method: 'POST', body: { companyId: doc!.company_id } });
    onOpen(r.id);
  });

  return (
    <Status {...d}>
      {doc && <>
        <section className="card">
          <div className="card-head">
            <h3>PGR v{doc.version} · {doc.company} <span className={DOC_STATUS[doc.status][1]}>{DOC_STATUS[doc.status][0]}</span></h3>
            <div className="actions no-print">
              <button className="btn" onClick={onBack}>Voltar às versões</button>
              {doc.status !== 'draft' && <button className="btn" onClick={() => window.print()}>Imprimir</button>}
              {staff && doc.status === 'published' && <button className="btn" disabled={s.busy} onClick={newVersion}>Iniciar revisão</button>}
              {canEdit && <>
                <button className="btn" onClick={() => setHeader(true)}>Dados do documento</button>
                <button className="btn danger" onClick={() => setConfirm('discard')}>Descartar rascunho</button>
                <button className="btn primary" onClick={() => setConfirm('publish')}>Publicar</button>
              </>}
            </div>
          </div>
          <dl className="doc-meta">
            <div><dt>Responsável técnico</dt><dd>{doc.responsible || <em>não informado</em>}</dd></div>
            <div><dt>CNPJ</dt><dd>{doc.cnpj ?? '—'}</dd></div>
            <div><dt>{doc.published_at ? 'Publicado' : 'Criado'}</dt><dd>{fmtDateTime(doc.published_at ?? doc.created_at)}{doc.published_by && ` por ${doc.published_by}`}</dd></div>
          </dl>
          {doc.scope_note && <p className="scope-note">{doc.scope_note}</p>}
          <FormError msg={s.error} />
          {draft && <p className="metric-label">Rascunho: só a equipe da consultoria vê. Ao publicar, o inventário fica congelado; mudanças exigem nova versão.</p>}
        </section>

        <div className="grid" style={{ marginTop: 14 }}>
          {(['critico', 'alto', 'moderado', 'baixo'] as Level[]).map((l) => (
            <section className="card" key={l}><div className="metric-label">Riscos {LEVEL[l].toLowerCase()}s</div>
              <div className="metric">{doc.hazards.filter((h) => h.risk_level === l).length}</div></section>))}
          <section className="card"><div className="metric-label">Psicossociais</div><div className="metric">{doc.hazards.filter((h) => h.category === 'psicossocial').length}</div></section>
          <section className="card"><div className="metric-label">Ações atrasadas</div><div className="metric">{doc.actions.filter((a) => a.overdue).length}</div></section>
        </div>

        <div className="toolbar no-print">
          <Tabs value={tab} onChange={setTab} items={[['inventory', 'Inventário de riscos'], ['matrix', 'Matriz de risco'], ['plan', 'Plano de ação']]} />
          {tab !== 'matrix' && <label style={{ marginLeft: 'auto' }}><span className="sr-only">Categoria</span>
            <select value={cat} onChange={(e) => setCat(e.target.value as Category | '')}>
              <option value="">Todas as categorias</option>
              {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>}
        </div>

        {tab === 'inventory' && <section className="card">
          <div className="card-head"><h3>Inventário de riscos</h3>{canEdit && <button className="btn primary no-print" onClick={() => setEditHazard('new')}>Adicionar risco</button>}</div>
          {hazards.length === 0 ? <div className="state">{doc.hazards.length ? 'Nenhum risco nesta categoria.' : 'Nenhum risco identificado ainda.'}</div> :
          <div className="table-wrap"><table>
            <thead><tr><th>Setor / atividade</th><th>Categoria</th><th>Perigo ou fator de risco</th><th>Possíveis danos</th><th>Expostos</th><th>Controles existentes</th><th title="Probabilidade × Severidade">P×S</th><th>Nível</th><th>Ações</th>{canEdit && <th className="no-print"><span className="sr-only">Editar</span></th>}</tr></thead>
            <tbody>{hazards.map((h) => (
              <tr key={h.id}>
                <td>{h.sector}{h.activity && <><br /><small className="metric-label">{h.activity}</small></>}</td>
                <td>{CATEGORY[h.category]}</td>
                <td>{h.hazard}{h.source && <><br /><small className="metric-label">Fonte: {h.source}</small></>}{h.assessment_method && <><br /><small className="metric-label">Avaliação: {h.assessment_method}</small></>}</td>
                <td>{h.possible_damage}</td><td>{h.exposed_count ?? '—'}</td><td>{h.existing_controls || '—'}</td>
                <td>{h.probability}×{h.severity}={h.risk_score}</td>
                <td><span className={LEVEL_PILL[h.risk_level]}>{LEVEL[h.risk_level]}</span></td>
                <td>{actionsOf(h.id).length}{canEdit && <button className="btn small no-print" style={{ marginLeft: 6 }} onClick={() => setEditAction({ hazard: h })}>+ ação</button>}</td>
                {canEdit && <td className="row-actions no-print">
                  <button className="btn small" onClick={() => setEditHazard(h)}>Editar</button>
                  <button className="btn small danger" disabled={s.busy} onClick={() => del(`/pgr/hazards/${h.id}`)}>Excluir</button></td>}
              </tr>))}</tbody>
          </table></div>}
        </section>}

        {tab === 'matrix' && <Matrix hazards={doc.hazards} />}

        {tab === 'plan' && <Plan m={m} doc={doc} hazards={hazards} staff={staff} onEdit={(hazard, action) => setEditAction({ hazard, action })} onChanged={d.reload} />}

        <p className="notice">A matriz 5×5 e as faixas de nível (até 4 baixo, até 9 moderado, até 16 alto, acima crítico) são o padrão do sistema. O responsável técnico deve validar o critério adotado. Riscos psicossociais precisam de avaliação com participação dos trabalhadores (NR-1, 1.5.3.3).</p>

        {editHazard && <HazardModal m={m} docId={doc.id} h={editHazard === 'new' ? null : editHazard}
          onClose={() => setEditHazard(null)} onDone={() => { setEditHazard(null); d.reload(); }} />}
        {editAction && <ActionModal m={m} hazard={editAction.hazard} a={editAction.action}
          onClose={() => setEditAction(null)} onDone={() => { setEditAction(null); d.reload(); }} />}
        {header && <HeaderModal m={m} doc={doc} onClose={() => setHeader(false)} onDone={() => { setHeader(false); d.reload(); }} />}
        {confirm && <ConfirmModal m={m} doc={doc} kind={confirm} onClose={() => setConfirm(null)}
          onDone={() => { setConfirm(null); if (confirm === 'discard') onBack(); else d.reload(); }} />}
      </>}
    </Status>
  );
}

function Matrix({ hazards }: { hazards: Hazard[] }) {
  return (
    <section className="card">
      <h3>Matriz de risco (probabilidade × severidade)</h3>
      <div className="table-wrap"><table className="matrix" aria-label="Matriz de risco: número de riscos por célula">
        <thead><tr><th>Probabilidade \ Severidade</th>{[1, 2, 3, 4, 5].map((s) => <th key={s}>{s} · {SEV[s]}</th>)}</tr></thead>
        <tbody>{[5, 4, 3, 2, 1].map((p) => (
          <tr key={p}><th>{p} · {PROB[p]}</th>
            {[1, 2, 3, 4, 5].map((s) => {
              const n = hazards.filter((h) => h.probability === p && h.severity === s).length;
              return <td key={s} className={`cell ${levelOf(p, s)}`} title={`${LEVEL[levelOf(p, s)]} (${p * s})`}>
                <span className="sr-only">{LEVEL[levelOf(p, s)]}: </span>{n || ''}</td>;
            })}</tr>))}</tbody>
      </table></div>
    </section>
  );
}

function Plan({ m, doc, hazards, staff, onEdit, onChanged }:
  { m: Membership; doc: Doc; hazards: Hazard[]; staff: boolean; onEdit: (h: Hazard, a?: Action) => void; onChanged: () => void }) {
  const s = useSubmit();
  const byId = new Map(hazards.map((h) => [h.id, h]));
  const rows = doc.actions.filter((a) => byId.has(a.hazard_id));
  const canTrack = staff && doc.status === 'published';
  const canEdit = staff && doc.status === 'draft';
  const setStatus = (a: Action, status: ActionStatus) =>
    s.run(async () => { await api(`/pgr/actions/${a.id}`, { tenant: m.tenant_id, method: 'PATCH', body: { status } }); onChanged(); });
  const del = (a: Action) => s.run(async () => { await api(`/pgr/actions/${a.id}`, { tenant: m.tenant_id, method: 'DELETE' }); onChanged(); });
  return (
    <section className="card">
      <h3>Plano de ação</h3>
      <FormError msg={s.error} />
      {rows.length === 0 ? <div className="state">Nenhuma medida cadastrada. Use “+ ação” no inventário.</div> :
      <div className="table-wrap"><table>
        <thead><tr><th>Risco</th><th>Medida</th><th>Tipo de controle</th><th>Responsável</th><th>Prazo</th><th>Situação</th>{(canEdit) && <th className="no-print"><span className="sr-only">Editar</span></th>}</tr></thead>
        <tbody>{rows.map((a) => { const h = byId.get(a.hazard_id)!; return (
          <tr key={a.id}>
            <td>{h.hazard}<br /><span className={LEVEL_PILL[h.risk_level]}>{LEVEL[h.risk_level]}</span></td>
            <td>{a.measure}</td><td>{CONTROL[a.control_type]}</td><td>{a.responsible || '—'}</td>
            <td>{a.due_date ? fmtDate(a.due_date) : '—'}{a.overdue && <> <span className="pill danger">Atrasada</span></>}</td>
            <td>{canTrack
              ? <select aria-label="Situação da ação" value={a.status} disabled={s.busy} onChange={(e) => setStatus(a, e.target.value as ActionStatus)}>
                  {Object.entries(ACTION_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              : <>{ACTION_STATUS[a.status]}{a.completed_at && <><br /><small className="metric-label">em {fmtDate(a.completed_at)}</small></>}</>}</td>
            {canEdit && <td className="row-actions no-print">
              <button className="btn small" onClick={() => onEdit(h, a)}>Editar</button>
              <button className="btn small danger" disabled={s.busy} onClick={() => del(a)}>Excluir</button></td>}
          </tr>); })}</tbody>
      </table></div>}
      {doc.status === 'published' && staff && <p className="metric-label">Na versão vigente, só a situação das ações pode ser atualizada. Para mudar medidas ou prazos, inicie uma revisão.</p>}
    </section>
  );
}

function HazardModal({ m, docId, h, onClose, onDone }: { m: Membership; docId: string; h: Hazard | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    sector: h?.sector ?? '', activity: h?.activity ?? '', category: h?.category ?? 'fisico' as Category, hazard: h?.hazard ?? '',
    source: h?.source ?? '', possibleDamage: h?.possible_damage ?? '', exposedCount: h?.exposed_count?.toString() ?? '',
    existingControls: h?.existing_controls ?? '', assessmentMethod: h?.assessment_method ?? '',
    probability: h?.probability ?? 3, severity: h?.severity ?? 3,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const s = useSubmit();
  const lvl = levelOf(+f.probability, +f.severity);
  const psy = f.category === 'psicossocial';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { ...f, probability: +f.probability, severity: +f.severity,
      exposedCount: f.exposedCount === '' ? null : +f.exposedCount,
      activity: f.activity || null, source: f.source || null, existingControls: f.existingControls || null, assessmentMethod: f.assessmentMethod || null };
    s.run(async () => {
      await api(h ? `/pgr/hazards/${h.id}` : `/pgr/${docId}/hazards`, { tenant: m.tenant_id, method: h ? 'PUT' : 'POST', body });
      onDone();
    });
  };
  return (
    <Modal title={h ? 'Editar risco' : 'Adicionar risco'} onClose={onClose}>
      <form className="form wide two-col" onSubmit={submit}>
        <label>Setor / GHE<input required maxLength={120} value={f.sector} onChange={set('sector')} /></label>
        <label>Atividade ou função<input maxLength={200} value={f.activity} onChange={set('activity')} /></label>
        <label>Categoria<select value={f.category} onChange={set('category')}>
          {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Trabalhadores expostos<input type="number" min={0} value={f.exposedCount} onChange={set('exposedCount')} /></label>
        <label className="full">{psy ? 'Fator de risco psicossocial' : 'Perigo'}
          <input required minLength={2} maxLength={300} list={psy ? 'psy-factors' : undefined} value={f.hazard} onChange={set('hazard')} />
          {psy && <datalist id="psy-factors">{PSYCHOSOCIAL_FACTORS.map((x) => <option key={x} value={x} />)}</datalist>}
        </label>
        <label className="full">Fonte ou circunstância<input maxLength={300} value={f.source} onChange={set('source')}
          placeholder={psy ? 'Ex.: organização do trabalho, gestão, relações interpessoais' : 'Ex.: máquina, processo, produto'} /></label>
        <label className="full">Possíveis lesões ou agravos à saúde<input required minLength={2} maxLength={500} value={f.possibleDamage} onChange={set('possibleDamage')}
          placeholder={psy ? 'Ex.: estresse, ansiedade, depressão, esgotamento' : ''} /></label>
        <label className="full">Medidas de controle existentes<textarea maxLength={1000} rows={2} value={f.existingControls} onChange={set('existingControls')} /></label>
        <label className="full">Método de avaliação<input maxLength={300} value={f.assessmentMethod} onChange={set('assessmentMethod')}
          placeholder={psy ? 'Ex.: questionário validado, entrevistas, grupos com trabalhadores' : 'Ex.: avaliação qualitativa, medição'} /></label>
        <label>Probabilidade<select value={f.probability} onChange={set('probability')}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {PROB[n]}</option>)}</select></label>
        <label>Severidade<select value={f.severity} onChange={set('severity')}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {SEV[n]}</option>)}</select></label>
        <p className="full" aria-live="polite">Nível do risco: <span className={LEVEL_PILL[lvl]}>{LEVEL[lvl]} ({+f.probability * +f.severity})</span>
          {(lvl === 'alto' || lvl === 'critico') && ' · exige medida no plano de ação para publicar'}</p>
        <FormError msg={s.error} />
        <div className="full form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}

function ActionModal({ m, hazard, a, onClose, onDone }: { m: Membership; hazard: Hazard; a?: Action; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ measure: a?.measure ?? '', controlType: a?.control_type ?? 'administrativa' as Control, responsible: a?.responsible ?? '', dueDate: a?.due_date ?? '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { measure: f.measure, controlType: f.controlType, responsible: f.responsible || null, dueDate: f.dueDate || null };
    s.run(async () => {
      await api(a ? `/pgr/actions/${a.id}` : `/pgr/hazards/${hazard.id}/actions`, { tenant: m.tenant_id, method: a ? 'PATCH' : 'POST', body });
      onDone();
    });
  };
  return (
    <Modal title={a ? 'Editar medida' : 'Nova medida de controle'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="metric-label">Risco: {hazard.hazard} · <span className={LEVEL_PILL[hazard.risk_level]}>{LEVEL[hazard.risk_level]}</span></p>
        <label>Medida<textarea required minLength={2} maxLength={500} rows={3} value={f.measure} onChange={set('measure')} /></label>
        <label>Tipo de controle (em ordem de prioridade)<select value={f.controlType} onChange={set('controlType')}>
          {Object.entries(CONTROL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Responsável<input maxLength={200} value={f.responsible} onChange={set('responsible')} /></label>
        <label>Prazo<input type="date" value={f.dueDate} onChange={set('dueDate')} /></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}

function HeaderModal({ m, doc, onClose, onDone }: { m: Membership; doc: Doc; onClose: () => void; onDone: () => void }) {
  const [responsible, setResponsible] = useState(doc.responsible ?? '');
  const [scopeNote, setScopeNote] = useState(doc.scope_note ?? '');
  const s = useSubmit();
  return (
    <Modal title="Dados do documento" onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); s.run(async () => {
        await api(`/pgr/${doc.id}`, { tenant: m.tenant_id, method: 'PATCH', body: { responsible, scopeNote } }); onDone(); }); }}>
        <label>Responsável técnico (nome e registro)<input maxLength={200} value={responsible} onChange={(e) => setResponsible(e.target.value)} /></label>
        <label>Abrangência, metodologia e observações<textarea maxLength={4000} rows={6} value={scopeNote} onChange={(e) => setScopeNote(e.target.value)} /></label>
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}

function ConfirmModal({ m, doc, kind, onClose, onDone }: { m: Membership; doc: Doc; kind: 'publish' | 'discard'; onClose: () => void; onDone: () => void }) {
  const s = useSubmit();
  const publish = kind === 'publish';
  const go = () => s.run(async () => {
    await api(publish ? `/pgr/${doc.id}/publish` : `/pgr/${doc.id}`, { tenant: m.tenant_id, method: publish ? 'POST' : 'DELETE' });
    onDone();
  });
  return (
    <Modal title={publish ? `Publicar PGR v${doc.version}?` : 'Descartar rascunho?'} onClose={onClose}>
      <p>{publish
        ? 'O inventário fica congelado e passa a ser a versão vigente, visível para a empresa cliente. A versão anterior, se houver, fica como substituída.'
        : 'O rascunho e todos os riscos e medidas dele serão apagados. As versões publicadas não mudam.'}</p>
      <FormError msg={s.error} />
      <div className="form-actions"><button className="btn" onClick={onClose}>Cancelar</button>
        <button className={publish ? 'btn primary' : 'btn danger-solid'} disabled={s.busy} onClick={go}>{publish ? 'Publicar' : 'Descartar'}</button></div>
    </Modal>
  );
}
