// Login (e-mail e senha) e aceite de convite.
import { useState } from 'react';
import { api, ApiError, DEMO, errorMessage, hasToken, ROLE_LABEL, setToken, type Role } from '../api';
import { FormError, useLoad, useSubmit } from '../ui';

const DEMO_USERS = [
  ['ana@alfa.test', 'Ana — admin da Alfa Segurança'],
  ['bruno@beta.test', 'Bruno — admin da Beta Consultoria'],
  ['carla@metalurgica.test', 'Carla — portal cliente (Metalúrgica)'],
  ['admin@prospecta.test', 'Superadmin da plataforma'],
];

function Brand({ sub }: { sub: string }) {
  return <div className="brand"><div className="logo">P</div><div><strong>Prospecta SST</strong><small style={{ color: 'var(--muted)' }}>{sub}</small></div></div>;
}

export function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const s = useSubmit();
  const [devOff, setDevOff] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const { token } = await api<{ token: string }>('/auth/login', { method: 'POST', body: { email, password } });
      setToken(token); onLogin();
    });
  };
  const dev = (em: string) => s.run(async () => {
    try {
      const { token } = await api<{ token: string }>('/auth/dev-login', { method: 'POST', body: { email: em } });
      setToken(token); onLogin();
    } catch (e) { if (e instanceof ApiError && e.status === 404) setDevOff(true); else throw e; }
  });

  return (
    <div className="login">
      <main className="card">
        <Brand sub="Gestão de saúde e segurança do trabalho" />
        <h1 className="page" style={{ fontSize: 20 }}>Entrar</h1>
        <form className="form" onSubmit={submit}>
          <label>E-mail<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Senha<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <FormError msg={s.error} />
          <button className="btn primary" disabled={s.busy}>{s.busy ? 'Entrando…' : 'Entrar'}</button>
        </form>
        {!devOff && (
          <details className="demo-box" open={DEMO}>
            <summary>Usuários de demonstração (desenvolvimento)</summary>
            <p className="sub">Dados fictícios. Senha de todos: <code>demo-senha-123</code>. {DEMO ? 'Clique para entrar.' : <>Só funciona com <code>ENABLE_DEV_LOGIN=true</code>.</>}</p>
            <div className="demo">
              {DEMO_USERS.map(([em, label]) => <button key={em} type="button" className="btn" onClick={() => dev(em)}>{label}<br /><small style={{ color: 'var(--muted)' }}>{em}</small></button>)}
            </div>
          </details>
        )}
      </main>
    </div>
  );
}

type Preview = { tenant_name: string; role: Role; email_hint: string; user_exists: boolean };

export function AcceptInvite({ token, onDone }: { token: string; onDone: () => void }) {
  const p = useLoad(() => api<Preview>(`/invitations/by-token/${encodeURIComponent(token)}`), [token]);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const s = useSubmit();
  const logged = hasToken();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!p.data?.user_exists && password !== confirm) { s.setError('As senhas não conferem.'); return; }
    s.run(async () => {
      const r = await api<{ token?: string }>(`/invitations/by-token/${encodeURIComponent(token)}/accept`, {
        method: 'POST', body: p.data?.user_exists ? {} : { name, password } });
      if (r.token) setToken(r.token);
      onDone();
    });
  };

  return (
    <div className="login">
      <main className="card">
        <Brand sub="Convite de acesso" />
        {p.loading && <div className="skeleton" />}
        {p.error && <p className="state error" role="alert">{errorMessage(new ApiError(404, 'invitation_invalid'))}</p>}
        {p.data && (
          <>
            <h1 className="page" style={{ fontSize: 20 }}>Entrar em {p.data.tenant_name}</h1>
            <p className="sub">Convite para <strong>{p.data.email_hint}</strong> como <strong>{ROLE_LABEL[p.data.role]}</strong>.</p>
            {p.data.user_exists && !logged ? (
              <>
                <p>Este e-mail já tem conta. Entre com ela e abra este link de novo para aceitar.</p>
                <a className="btn primary" href="/">Ir para o login</a>
              </>
            ) : (
              <form className="form" onSubmit={submit}>
                {!p.data.user_exists && (
                  <>
                    <label>Seu nome<input required minLength={2} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
                    <label>Crie uma senha<input type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                      <small className="metric-label">Mínimo de 10 caracteres.</small></label>
                    <label>Confirme a senha<input type="password" required minLength={10} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
                  </>
                )}
                <FormError msg={s.error} />
                <button className="btn primary" disabled={s.busy}>{s.busy ? 'Aceitando…' : 'Aceitar convite'}</button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
