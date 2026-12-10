// Usuários e acessos: membros, convites, revogação e escopo de empresas.
import { useState } from 'react';
import { api, DEMO, inviteUrl, fmtDate, ROLE_LABEL, type Company, type Me, type Membership, type Role } from '../api';
import { FormError, Modal, PageHead, Status, Tabs, useLoad, useSubmit } from '../ui';

type Member = { id: string; name: string; email: string; role: Role; status: string; company_ids: string[] };
type Invite = { id: string; email: string; role: Role; company_ids: string[]; created_at: string; expires_at: string; accepted_at: string | null; revoked_at: string | null };

const isClientRole = (r: Role) => r === 'client_admin' || r === 'client_viewer';

export function Members({ m, me }: { m: Membership; me: Me }) {
  const [tab, setTab] = useState<'members' | 'invites'>('members');
  const members = useLoad(() => api<{ items: Member[] }>('/members', { tenant: m.tenant_id }), [m.tenant_id]);
  const invites = useLoad(() => api<{ items: Invite[] }>('/invitations', { tenant: m.tenant_id }), [m.tenant_id]);
  const companies = useLoad(() => api<{ items: Company[] }>('/companies', { tenant: m.tenant_id }), [m.tenant_id]);
  const [inviting, setInviting] = useState(false);
  const [scoping, setScoping] = useState<Member | null>(null);
  const [revoking, setRevoking] = useState<Member | null>(null);
  const names = new Map(companies.data?.items.map((c) => [c.id, c.name]));
  const scopeText = (ids: string[]) => ids.map((id) => names.get(id) ?? '—').join(', ');

  const revokeInvite = async (id: string) => {
    await api(`/invitations/${id}/revoke`, { tenant: m.tenant_id, method: 'POST' });
    invites.reload();
  };

  return (
    <>
      <PageHead title="Usuários e acessos" sub="Quem acessa esta consultoria e o que cada pessoa pode ver."
        actions={<button className="btn primary" onClick={() => setInviting(true)}>Convidar usuário</button>} />
      <Tabs value={tab} onChange={setTab} items={[['members', 'Membros'], ['invites', 'Convites']]} />
      {tab === 'members' && (
        <section className="card"><Status {...members} empty={members.data?.items.length === 0}>
          <div className="table-wrap"><table>
            <thead><tr><th>Nome</th><th>E-mail</th><th>Papel</th><th>Empresas visíveis</th><th>Status</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>{members.data?.items.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td><td>{u.email}</td><td>{ROLE_LABEL[u.role]}</td>
                <td>{isClientRole(u.role) ? scopeText(u.company_ids) || 'Nenhuma' : 'Todas'}</td>
                <td><span className={`pill ${u.status === 'active' ? '' : 'warn'}`}>{u.status === 'active' ? 'Ativo' : 'Revogado'}</span></td>
                <td className="row-actions">
                  {u.status === 'active' && isClientRole(u.role) && <button className="btn small" onClick={() => setScoping(u)}>Empresas</button>}
                  {u.status === 'active' && u.id !== me.user.id && <button className="btn small danger" onClick={() => setRevoking(u)}>Revogar</button>}
                </td>
              </tr>))}</tbody>
          </table></div>
        </Status></section>
      )}
      {tab === 'invites' && (
        <section className="card"><Status {...invites} empty={invites.data?.items.length === 0} emptyText="Nenhum convite enviado.">
          <div className="table-wrap"><table>
            <thead><tr><th>E-mail</th><th>Papel</th><th>Enviado</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>{invites.data?.items.map((i) => {
              const st = i.accepted_at ? ['Aceito', ''] : i.revoked_at ? ['Revogado', 'warn'] : new Date(i.expires_at) < new Date() ? ['Expirado', 'warn'] : ['Pendente', 'info'];
              return (
                <tr key={i.id}><td>{i.email}</td><td>{ROLE_LABEL[i.role]}</td><td>{fmtDate(i.created_at)}</td>
                  <td><span className={`pill ${st[1]}`}>{st[0]}</span></td>
                  <td className="row-actions">{st[0] === 'Pendente' && <button className="btn small danger" onClick={() => revokeInvite(i.id)}>Revogar</button>}</td></tr>);
            })}</tbody>
          </table></div>
        </Status></section>
      )}
      {inviting && <InviteModal m={m} companies={companies.data?.items ?? []} onClose={() => { setInviting(false); invites.reload(); }} />}
      {scoping && <ScopeModal m={m} member={scoping} companies={companies.data?.items ?? []} onClose={() => setScoping(null)} onDone={() => { setScoping(null); members.reload(); }} />}
      {revoking && <RevokeModal m={m} member={revoking} onClose={() => setRevoking(null)} onDone={() => { setRevoking(null); members.reload(); }} />}
    </>
  );
}

function CompanyChecks({ companies, value, onChange }: { companies: Company[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="checks"><legend>Empresas que esta pessoa pode ver</legend>
      {companies.map((c) => (
        <label key={c.id} className="check"><input type="checkbox" checked={value.includes(c.id)}
          onChange={(e) => onChange(e.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))} />{c.name}</label>
      ))}
    </fieldset>
  );
}

function InviteModal({ m, companies, onClose }: { m: Membership; companies: Company[]; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('tenant_professional');
  const [companyIds, setCompanyIds] = useState<string[]>([]);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const r = await api<{ acceptPath: string }>('/invitations', { tenant: m.tenant_id, method: 'POST', body: { email, role, companyIds } });
      setLink(inviteUrl(r.acceptPath));
    });
  };
  return (
    <Modal title="Convidar usuário" onClose={onClose}>
      {link ? (
        <div className="form">
          <p>Convite criado. <strong>Envie este link para {email}</strong>. Ele vale por 7 dias, só pode ser usado uma vez e não será exibido de novo.</p>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link do convite" />
          <p className="sub">O envio automático por e-mail será habilitado quando um provedor de e-mail for configurado.</p>
          <div className="form-actions">
            <button className="btn" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? 'Copiado ✓' : 'Copiar link'}</button>
            {DEMO && <button className="btn" onClick={() => { location.hash = link.split('#')[1]; }}>Abrir convite aqui</button>}
            <button className="btn primary" onClick={onClose}>Concluir</button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <label>E-mail<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Papel<select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select></label>
          {isClientRole(role) && <CompanyChecks companies={companies} value={companyIds} onChange={setCompanyIds} />}
          <FormError msg={s.error} />
          <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn primary" disabled={s.busy || (isClientRole(role) && !companyIds.length)}>{s.busy ? 'Criando…' : 'Criar convite'}</button></div>
        </form>
      )}
    </Modal>
  );
}

function ScopeModal({ m, member, companies, onClose, onDone }: { m: Membership; member: Member; companies: Company[]; onClose: () => void; onDone: () => void }) {
  const [ids, setIds] = useState(member.company_ids);
  const s = useSubmit();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => { await api(`/members/${member.id}/scopes`, { tenant: m.tenant_id, method: 'PUT', body: { companyIds: ids } }); onDone(); });
  };
  return (
    <Modal title={`Empresas de ${member.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <CompanyChecks companies={companies} value={ids} onChange={setIds} />
        {!ids.length && <p className="sub">Sem empresas, esta pessoa não verá nenhum dado.</p>}
        <FormError msg={s.error} />
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={s.busy}>Salvar</button></div>
      </form>
    </Modal>
  );
}

function RevokeModal({ m, member, onClose, onDone }: { m: Membership; member: Member; onClose: () => void; onDone: () => void }) {
  const s = useSubmit();
  return (
    <Modal title="Revogar acesso" onClose={onClose}>
      <div className="form">
        <p><strong>{member.name}</strong> perderá o acesso a esta consultoria imediatamente. Para devolver o acesso, envie um novo convite.</p>
        <FormError msg={s.error} />
        <div className="form-actions"><button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn danger-solid" disabled={s.busy} onClick={() => s.run(async () => { await api(`/members/${member.id}/revoke`, { tenant: m.tenant_id, method: 'POST' }); onDone(); })}>Revogar acesso</button></div>
      </div>
    </Modal>
  );
}
