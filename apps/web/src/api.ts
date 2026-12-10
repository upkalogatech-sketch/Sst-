// Cliente HTTP. O tenant escolhido vai no header X-Tenant-Id, mas quem
// autoriza é o servidor (membership + RLS). O token fica só em memória/sessão.
export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

let token: string | null = sessionStorage.getItem('token');
export const setToken = (t: string | null) => {
  token = t;
  t ? sessionStorage.setItem('token', t) : sessionStorage.removeItem('token');
};
export const hasToken = () => !!token;

export async function api<T>(path: string, opts: { tenant?: string; method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.tenant ? { 'x-tenant-id': opts.tenant } : {}),
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'erro');
  return data as T;
}

export type Membership = { tenant_id: string; tenant_name: string; tenant_slug: string; role: Role };
export type Role = 'tenant_admin' | 'tenant_professional' | 'client_admin' | 'client_viewer';
export type Me = { user: { id: string; name: string; email: string; is_platform_admin: boolean }; memberships: Membership[] };
export type Company = { id: string; name: string; cnpj: string | null; status: string; workers: number };
export type Worker = { id: string; name: string; job_title: string | null; status: string; company: string };
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
