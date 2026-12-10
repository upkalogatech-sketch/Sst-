-- 002 — Acessos: credenciais, sessões revogáveis, convites e revogação.
--
-- Senhas: hash scrypt gerado na API; o banco só guarda o hash.
-- Sessões: o token de sessão carrega o id da sessão, conferido a cada
-- requisição; revogar a sessão invalida o token na hora.
-- Convites: o banco guarda apenas o SHA-256 do token; o token em claro só
-- aparece uma vez, para quem criou o convite.

BEGIN;

CREATE TABLE user_credentials (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password_hash  text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE invitations (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  email        text NOT NULL CHECK (email = lower(email)),
  role         text NOT NULL CHECK (role IN
                 ('tenant_admin','tenant_professional','client_admin','client_viewer')),
  company_ids  uuid[] NOT NULL DEFAULT '{}',
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  revoked_at   timestamptz,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  -- papéis de cliente precisam de ao menos uma empresa no escopo
  CHECK (role NOT IN ('client_admin','client_viewer') OR cardinality(company_ids) > 0)
);
CREATE INDEX invitations_tenant_idx ON invitations (tenant_id, created_at DESC);

-- ---------------------------------------------------------------- funções
-- Dados de login: só a API (prospecta_app) pode chamar.
CREATE FUNCTION app.login_lookup(p_email text)
RETURNS TABLE (user_id uuid, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, c.password_hash FROM users u
  JOIN user_credentials c ON c.user_id = u.id
  WHERE u.email = lower(p_email) AND u.status = 'active'
$$;

CREATE FUNCTION app.create_session(p_user uuid, p_ttl_seconds integer) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO sessions (user_id, expires_at)
  SELECT id, now() + make_interval(secs => p_ttl_seconds) FROM users
  WHERE id = p_user AND status = 'active'
  RETURNING id
$$;

-- Devolve o usuário de uma sessão válida (não expirada, não revogada).
CREATE FUNCTION app.session_user_id(p_session uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = p_session AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'
$$;

-- Só o dono da sessão pode encerrá-la (logout).
CREATE FUNCTION app.revoke_session(p_session uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE sessions SET revoked_at = now()
  WHERE id = p_session AND user_id = app.current_user_id() AND revoked_at IS NULL
$$;

-- Consulta pública de convite (para a tela de aceite): sem e-mail completo.
CREATE FUNCTION app.invitation_preview(p_token_hash text)
RETURNS TABLE (tenant_name text, role text, email_hint text, user_exists boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.name, i.role,
         left(i.email, 2) || '***@' || split_part(i.email, '@', 2),
         EXISTS (SELECT 1 FROM users u WHERE u.email = i.email)
  FROM invitations i JOIN tenants t ON t.id = i.tenant_id
  WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    AND i.expires_at > now() AND t.status IN ('onboarding','active')
$$;

-- Aceite: cria o usuário (se novo) com a senha, a membership e os escopos.
-- Usuário que já existe NÃO tem a senha trocada por convite (evita tomada de conta);
-- nesse caso exige-se que já esteja autenticado como esse usuário (p_auth_user).
CREATE FUNCTION app.accept_invitation(p_token_hash text, p_name text, p_password_hash text, p_auth_user uuid)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  inv invitations%ROWTYPE;
  uid uuid;
BEGIN
  SELECT * INTO inv FROM invitations
  WHERE token_hash = p_token_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invitation_invalid' USING ERRCODE = 'P0002'; END IF;

  SELECT id INTO uid FROM users WHERE email = inv.email;
  IF uid IS NULL THEN
    IF p_password_hash IS NULL OR coalesce(length(trim(p_name)), 0) < 2 THEN
      RAISE EXCEPTION 'name_and_password_required' USING ERRCODE = '22023';
    END IF;
    INSERT INTO users (email, name) VALUES (inv.email, trim(p_name)) RETURNING id INTO uid;
    INSERT INTO user_credentials (user_id, password_hash) VALUES (uid, p_password_hash);
  ELSIF p_auth_user IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'login_required' USING ERRCODE = '28000';
  END IF;

  INSERT INTO memberships (tenant_id, user_id, role, status)
  VALUES (inv.tenant_id, uid, inv.role, 'active')
  ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active';

  DELETE FROM user_company_scopes WHERE tenant_id = inv.tenant_id AND user_id = uid;
  INSERT INTO user_company_scopes (tenant_id, user_id, company_id)
  SELECT inv.tenant_id, uid, c FROM unnest(inv.company_ids) c;

  UPDATE invitations SET accepted_at = now() WHERE id = inv.id;
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id)
  VALUES (inv.tenant_id, uid, 'invitation.accept', 'invitation', inv.id);
  RETURN uid;
END $$;

-- ---------------------------------------------------------------- RLS
ALTER TABLE user_credentials ENABLE ROW LEVEL SECURITY; ALTER TABLE user_credentials FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions         ENABLE ROW LEVEL SECURITY; ALTER TABLE sessions         FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations      ENABLE ROW LEVEL SECURITY; ALTER TABLE invitations      FORCE ROW LEVEL SECURITY;
-- user_credentials: nenhuma política → o app nunca lê hashes diretamente.

CREATE POLICY sessions_own ON sessions FOR SELECT USING (user_id = app.current_user_id());

-- Convites: admin da consultoria gerencia os do próprio tenant; superadmin
-- só pode convidar o administrador inicial (onboarding).
CREATE POLICY invitations_tenant ON invitations FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin')
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() = 'tenant_admin'
              AND invited_by = app.current_user_id());
CREATE POLICY invitations_platform_read ON invitations FOR SELECT
  USING (app.is_platform_admin() AND role = 'tenant_admin');
CREATE POLICY invitations_platform_insert ON invitations FOR INSERT
  WITH CHECK (app.is_platform_admin() AND role = 'tenant_admin' AND invited_by = app.current_user_id());

-- Escopos de convite precisam pertencer ao mesmo tenant.
CREATE FUNCTION app.check_invitation_companies() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(NEW.company_ids) c
             WHERE NOT EXISTS (SELECT 1 FROM client_companies cc WHERE cc.tenant_id = NEW.tenant_id AND cc.id = c)) THEN
    RAISE EXCEPTION 'company_not_in_tenant' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invitations_companies BEFORE INSERT OR UPDATE OF company_ids ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.check_invitation_companies();

-- ---------------------------------------------------------------- posse e grants
GRANT CREATE ON SCHEMA app TO prospecta_rls;
GRANT SELECT ON user_credentials, sessions, invitations, client_companies TO prospecta_rls;
GRANT INSERT ON users, user_credentials, sessions, memberships, user_company_scopes, audit_logs TO prospecta_rls;
GRANT UPDATE (revoked_at) ON sessions TO prospecta_rls;
GRANT UPDATE (role, status) ON memberships TO prospecta_rls;
GRANT UPDATE (accepted_at) ON invitations TO prospecta_rls;
GRANT DELETE ON user_company_scopes TO prospecta_rls;
ALTER FUNCTION app.login_lookup(text)                          OWNER TO prospecta_rls;
ALTER FUNCTION app.create_session(uuid, integer)               OWNER TO prospecta_rls;
ALTER FUNCTION app.session_user_id(uuid)                       OWNER TO prospecta_rls;
ALTER FUNCTION app.revoke_session(uuid)                        OWNER TO prospecta_rls;
ALTER FUNCTION app.invitation_preview(text)                    OWNER TO prospecta_rls;
ALTER FUNCTION app.accept_invitation(text, text, text, uuid)   OWNER TO prospecta_rls;
ALTER FUNCTION app.check_invitation_companies()                OWNER TO prospecta_rls;
REVOKE CREATE ON SCHEMA app FROM prospecta_rls;

-- Funções sensíveis: somente a API.
REVOKE EXECUTE ON FUNCTION app.login_lookup(text), app.create_session(uuid, integer),
  app.accept_invitation(text, text, text, uuid) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prospecta_app') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO prospecta_app;
    GRANT SELECT ON sessions TO prospecta_app;
    GRANT SELECT, INSERT, UPDATE ON invitations TO prospecta_app;
  END IF;
END $$;

COMMIT;
