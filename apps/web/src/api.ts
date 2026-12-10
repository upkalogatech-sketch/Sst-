// Cliente HTTP. O tenant escolhido vai no header X-Tenant-Id, mas quem
// autoriza é o servidor (membership + RLS). O token fica na sessão do navegador.
export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export const DEMO = import.meta.env.VITE_DEMO === '1';
const store = (() => { try { return DEMO ? null : sessionStorage; } catch { return null; } })();
let token: string | null = store?.getItem('token') ?? null;
export const setToken = (t: string | null) => {
  token = t;
  if (t) store?.setItem('token', t); else store?.removeItem('token');
};

// Link absoluto para um caminho de convite (/convite/... ou #convite-... na demonstração).
export const inviteUrl = (p: string) => (p.startsWith('#') ? location.href.split('#')[0] + p : location.origin + p);
export const hasToken = () => !!token;

export async function api<T>(path: string, opts: { tenant?: string; method?: string; body?: unknown } = {}): Promise<T> {
  if (DEMO) {
    const { demoFetch } = await import('./demo');
    const r = await demoFetch(path, opts.method ?? 'GET', opts.body, token, opts.tenant ?? null);
    if (!r.ok) throw new ApiError(r.status, r.data.error);
    return r.data as T;
  }
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.tenant ? { 'x-tenant-id': opts.tenant } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'erro');
  return data as T;
}

// Mensagens em português para os códigos de erro do servidor.
const MESSAGES: Record<string, string> = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  too_many_attempts: 'Muitas tentativas. Aguarde alguns minutos.',
  forbidden: 'Você não tem permissão para esta ação.',
  plan_limit_reached: 'Limite do plano atingido. Fale com o administrador da plataforma.',
  subscription_suspended: 'Assinatura suspensa: novos cadastros estão bloqueados.',
  insufficient_stock: 'Estoque insuficiente para esta entrega.',
  ca_expired: 'O CA deste EPI está vencido. Entrega bloqueada.',
  worker_inactive: 'Trabalhador desligado.',
  invalid_quantity: 'Quantidade inválida.',
  evidence_required: 'Colete a assinatura antes de registrar.',
  company_scope_required: 'Escolha ao menos uma empresa para usuários de cliente.',
  invitation_invalid: 'Convite inválido, expirado ou já utilizado.',
  login_required: 'Este e-mail já tem conta. Entre com ela e abra o link de novo.',
  name_and_password_required: 'Informe nome e senha.',
  cannot_revoke_self: 'Você não pode revogar o próprio acesso.',
  conflict: 'Registro duplicado.',
  invalid_input: 'Verifique os dados informados.',
  invalid_reference: 'Referência inválida.',
  pgr_locked: 'Esta versão do PGR está publicada e não pode ser alterada. Inicie uma revisão.',
  pgr_draft_exists: 'Já existe um rascunho do PGR para esta empresa.',
  pgr_not_found: 'PGR não encontrado.',
  pgr_responsible_required: 'Informe o responsável técnico em “Dados do documento” antes de publicar.',
  pgr_empty: 'Inclua ao menos um risco no inventário antes de publicar.',
  pgr_action_required: 'Todo risco alto ou crítico precisa de ao menos uma medida no plano de ação.',
};
export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? MESSAGES[e.code] ?? 'Não foi possível concluir. Tente novamente.' : 'Falha de conexão.';

export type Role = 'tenant_admin' | 'tenant_professional' | 'client_admin' | 'client_viewer';
export type Membership = { tenant_id: string; tenant_name: string; tenant_slug: string; role: Role };
export type Me = { user: { id: string; name: string; email: string; is_platform_admin: boolean }; memberships: Membership[] };
export type Company = { id: string; name: string; cnpj: string | null; status: string; workers: number };
export type Worker = { id: string; name: string; job_title: string | null; status: string; company: string; company_id: string };
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export const ROLE_LABEL: Record<Role, string> = {
  tenant_admin: 'Administrador da consultoria', tenant_professional: 'Profissional SST',
  client_admin: 'Gestor da empresa cliente', client_viewer: 'Consulta (empresa cliente)',
};
export const fmtDate = (s: string) => new Date(s.length === 10 ? s + 'T12:00:00' : s).toLocaleDateString('pt-BR');
export const fmtDateTime = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
