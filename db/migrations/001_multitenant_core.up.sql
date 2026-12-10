-- 001 — Núcleo multitenant: tenants, usuários, memberships, empresas clientes,
-- estabelecimentos, trabalhadores, planos, assinaturas e auditoria.
--
-- Executar como prospecta_owner (dono das tabelas). O usuário de aplicação
-- prospecta_app NÃO é dono e NÃO tem BYPASSRLS (ver scripts/db.sh).
--
-- Contexto de segurança: a API, DEPOIS de validar a sessão e a membership,
-- define por transação:
--   SELECT set_config('app.user_id',   '<uuid>', true);
--   SELECT set_config('app.tenant_id', '<uuid>', true);
-- As políticas abaixo ainda conferem a membership no banco (defesa em
-- profundidade): um tenant_id forjado sem membership não enxerga nada.

BEGIN;

CREATE SCHEMA IF NOT EXISTS app;

-- ---------------------------------------------------------------- contexto
CREATE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE FUNCTION app.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

-- ---------------------------------------------------------------- plataforma
CREATE TABLE plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE,
  name          text NOT NULL,
  -- Limites configuráveis; NULL = sem limite. Preços NÃO são definidos aqui.
  max_companies integer CHECK (max_companies IS NULL OR max_companies >= 0),
  max_workers   integer CHECK (max_workers   IS NULL OR max_workers   >= 0),
  max_users     integer CHECK (max_users     IS NULL OR max_users     >= 0),
  modules       text[] NOT NULL DEFAULT '{}',
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,63}$'),
  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'active'
              CHECK (status IN ('onboarding','active','suspended','closed')),
  -- White label: apenas apresentação. NUNCA usado para autorização.
  branding    jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL UNIQUE CHECK (email = lower(email)),
  name               text NOT NULL,
  -- Superadmin gerencia a plataforma; NÃO tem acesso padrão a dados de tenants.
  is_platform_admin  boolean NOT NULL DEFAULT false,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id     uuid NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
  role        text NOT NULL CHECK (role IN
                ('tenant_admin','tenant_professional','client_admin','client_viewer')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','revoked')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  plan_id            uuid NOT NULL REFERENCES plans(id),
  status             text NOT NULL DEFAULT 'trialing'
                     CHECK (status IN ('trialing','active','past_due','suspended','canceled')),
  provider           text,          -- provedor de cobrança ainda não escolhido
  provider_ref       text,
  current_period_end timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subscriptions_one_current ON subscriptions (tenant_id)
  WHERE status IN ('trialing','active','past_due','suspended');

-- ---------------------------------------------------------------- domínio
CREATE TABLE client_companies (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  cnpj        text CHECK (cnpj IS NULL OR cnpj ~ '^[0-9]{14}$'),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, cnpj)
);

-- Escopo de usuários de empresa cliente: quais empresas cada um vê.
CREATE TABLE user_company_scopes (
  tenant_id   uuid NOT NULL,
  user_id     uuid NOT NULL,
  company_id  uuid NOT NULL,
  PRIMARY KEY (tenant_id, user_id, company_id),
  FOREIGN KEY (tenant_id, user_id)    REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE establishments (
  tenant_id   uuid NOT NULL,
  company_id  uuid NOT NULL,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  cnpj_cno    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX establishments_tenant_company_idx ON establishments (tenant_id, company_id);

CREATE TABLE workers (
  tenant_id         uuid NOT NULL,
  company_id        uuid NOT NULL,
  establishment_id  uuid,
  id                uuid NOT NULL DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  job_title         text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','terminated')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE RESTRICT,
  -- Composta: impede apontar para estabelecimento de outra empresa/tenant.
  FOREIGN KEY (tenant_id, company_id, establishment_id)
    REFERENCES establishments (tenant_id, company_id, id) ON DELETE RESTRICT
);
CREATE INDEX workers_tenant_company_idx ON workers (tenant_id, company_id);

-- Auditoria: somente inserção pelo app; sem dados sensíveis em "meta".
CREATE TABLE audit_logs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      uuid REFERENCES tenants(id),
  actor_user_id  uuid REFERENCES users(id),
  action         text NOT NULL,
  entity         text,
  entity_id      uuid,
  meta           jsonb NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON audit_logs (tenant_id, created_at DESC);

-- ---------------------------------------------------------------- helpers
-- SECURITY DEFINER para consultar memberships sem recursão de RLS.
-- search_path fixo para evitar sequestro de funções.
CREATE FUNCTION app.member_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.role FROM memberships m
  JOIN users u ON u.id = m.user_id AND u.status = 'active'
  JOIN tenants t ON t.id = m.tenant_id AND t.status IN ('onboarding','active')
  WHERE m.tenant_id = app.current_tenant_id()
    AND m.user_id   = app.current_user_id()
    AND m.status    = 'active'
$$;

CREATE FUNCTION app.is_member() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT app.member_role() IS NOT NULL $$;

CREATE FUNCTION app.can_see_company(p_tenant uuid, p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_tenant = app.current_tenant_id() AND (
    app.member_role() IN ('tenant_admin','tenant_professional')
    OR EXISTS (SELECT 1 FROM user_company_scopes s
               WHERE s.tenant_id = p_tenant AND s.company_id = p_company
                 AND s.user_id = app.current_user_id())
  )
$$;

CREATE FUNCTION app.is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT is_platform_admin FROM users
                   WHERE id = app.current_user_id() AND status = 'active'), false)
$$;

-- Memberships do próprio usuário (antes de escolher tenant).
CREATE FUNCTION app.my_memberships()
RETURNS TABLE (tenant_id uuid, tenant_name text, tenant_slug text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.name, t.slug, m.role
  FROM memberships m JOIN tenants t ON t.id = m.tenant_id
  WHERE m.user_id = app.current_user_id() AND m.status = 'active'
    AND t.status IN ('onboarding','active')
  ORDER BY t.name
$$;

-- Lookup de login: devolve só o id de usuário ativo. Ao trocar para OIDC,
-- substituir pelo vínculo com o "sub" do provedor.
CREATE FUNCTION app.user_id_by_email(p_email text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM users WHERE email = lower(p_email) AND status = 'active'
$$;

-- As funções SECURITY DEFINER pertencem a prospecta_rls (NOLOGIN, BYPASSRLS),
-- que só tem SELECT nas tabelas de controle de acesso. Assim as políticas não
-- entram em recursão e nem o app nem o dono das tabelas ganham BYPASSRLS.
GRANT USAGE ON SCHEMA public, app TO prospecta_rls;
GRANT CREATE ON SCHEMA app TO prospecta_rls;  -- exigido p/ transferir posse; revogado abaixo
GRANT SELECT ON users, tenants, memberships, user_company_scopes TO prospecta_rls;
ALTER FUNCTION app.member_role()                OWNER TO prospecta_rls;
ALTER FUNCTION app.can_see_company(uuid, uuid)  OWNER TO prospecta_rls;
ALTER FUNCTION app.is_platform_admin()          OWNER TO prospecta_rls;
ALTER FUNCTION app.my_memberships()             OWNER TO prospecta_rls;
ALTER FUNCTION app.user_id_by_email(text)       OWNER TO prospecta_rls;
REVOKE CREATE ON SCHEMA app FROM prospecta_rls;

-- ---------------------------------------------------------------- RLS
ALTER TABLE tenants             ENABLE ROW LEVEL SECURITY; ALTER TABLE tenants             FORCE ROW LEVEL SECURITY;
ALTER TABLE users               ENABLE ROW LEVEL SECURITY; ALTER TABLE users               FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships         ENABLE ROW LEVEL SECURITY; ALTER TABLE memberships         FORCE ROW LEVEL SECURITY;
ALTER TABLE plans               ENABLE ROW LEVEL SECURITY; ALTER TABLE plans               FORCE ROW LEVEL SECURITY;
ALTER TABLE subscriptions       ENABLE ROW LEVEL SECURITY; ALTER TABLE subscriptions       FORCE ROW LEVEL SECURITY;
ALTER TABLE client_companies    ENABLE ROW LEVEL SECURITY; ALTER TABLE client_companies    FORCE ROW LEVEL SECURITY;
ALTER TABLE user_company_scopes ENABLE ROW LEVEL SECURITY; ALTER TABLE user_company_scopes FORCE ROW LEVEL SECURITY;
ALTER TABLE establishments      ENABLE ROW LEVEL SECURITY; ALTER TABLE establishments      FORCE ROW LEVEL SECURITY;
ALTER TABLE workers             ENABLE ROW LEVEL SECURITY; ALTER TABLE workers             FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs          ENABLE ROW LEVEL SECURITY; ALTER TABLE audit_logs          FORCE ROW LEVEL SECURITY;

CREATE POLICY plans_read ON plans FOR SELECT USING (active OR app.is_platform_admin());
CREATE POLICY plans_admin ON plans FOR ALL
  USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());

-- Superadmin vê o cadastro dos tenants (não os dados de domínio deles).
CREATE POLICY tenants_read ON tenants FOR SELECT
  USING ((id = app.current_tenant_id() AND app.is_member()) OR app.is_platform_admin());
CREATE POLICY tenants_admin ON tenants FOR ALL
  USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());

CREATE POLICY users_read ON users FOR SELECT USING (
  id = app.current_user_id()
  OR (app.member_role() = 'tenant_admin' AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant_id()))
);

CREATE POLICY memberships_read ON memberships FOR SELECT USING (
  user_id = app.current_user_id()
  OR (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
);
CREATE POLICY memberships_write ON memberships FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin');

CREATE POLICY subscriptions_read ON subscriptions FOR SELECT USING (
  (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
  OR app.is_platform_admin()
);
CREATE POLICY subscriptions_admin ON subscriptions FOR ALL
  USING (app.is_platform_admin()) WITH CHECK (app.is_platform_admin());

CREATE POLICY companies_read ON client_companies FOR SELECT
  USING (app.can_see_company(tenant_id, id));
CREATE POLICY companies_write ON client_companies FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin');

CREATE POLICY scopes_rw ON user_company_scopes FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND
              (app.member_role() = 'tenant_admin' OR user_id = app.current_user_id()))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin');

CREATE POLICY establishments_read ON establishments FOR SELECT
  USING (app.can_see_company(tenant_id, company_id));
CREATE POLICY establishments_write ON establishments FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'));

CREATE POLICY workers_read ON workers FOR SELECT
  USING (app.can_see_company(tenant_id, company_id));
CREATE POLICY workers_write ON workers FOR ALL
  USING      (app.can_see_company(tenant_id, company_id)
              AND app.member_role() IN ('tenant_admin','tenant_professional','client_admin'))
  WITH CHECK (app.can_see_company(tenant_id, company_id)
              AND app.member_role() IN ('tenant_admin','tenant_professional','client_admin'));

CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (
  actor_user_id = app.current_user_id()
  AND (tenant_id IS NULL OR tenant_id = app.current_tenant_id())
);
CREATE POLICY audit_read ON audit_logs FOR SELECT USING (
  (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
  OR (tenant_id IS NULL AND app.is_platform_admin())
);

-- ---------------------------------------------------------------- grants
REVOKE ALL ON SCHEMA app FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prospecta_app') THEN
    GRANT USAGE ON SCHEMA public, app TO prospecta_app;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO prospecta_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      tenants, users, memberships, plans, subscriptions, client_companies,
      user_company_scopes, establishments, workers TO prospecta_app;
    GRANT SELECT, INSERT ON audit_logs TO prospecta_app;  -- sem UPDATE/DELETE
  END IF;
END $$;

COMMIT;
