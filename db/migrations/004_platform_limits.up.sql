-- 004 — Plataforma: limites de plano no banco, uso por tenant e visão do superadmin.
--
-- Limites são verificados por TRIGGER (vale para qualquer rota) e travam a
-- assinatura do tenant com FOR UPDATE: inserções concorrentes do mesmo tenant
-- são serializadas e não ultrapassam o limite.
-- Assinatura suspensa/cancelada bloqueia novos cadastros (leitura e exportação
-- continuam disponíveis).

BEGIN;

CREATE FUNCTION app.enforce_plan_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  sub subscriptions%ROWTYPE; pl plans%ROWTYPE; lim integer; used integer;
BEGIN
  IF TG_TABLE_NAME = 'memberships' AND NEW.status <> 'active' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'memberships' AND OLD.status = 'active' THEN RETURN NEW; END IF;

  SELECT * INTO sub FROM subscriptions
  WHERE tenant_id = NEW.tenant_id AND status IN ('trialing','active','past_due','suspended')
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_subscription' USING ERRCODE = 'P0001'; END IF;
  IF sub.status = 'suspended' THEN RAISE EXCEPTION 'subscription_suspended' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO pl FROM plans WHERE id = sub.plan_id;

  IF TG_TABLE_NAME = 'client_companies' THEN
    lim := pl.max_companies;
    SELECT count(*) INTO used FROM client_companies WHERE tenant_id = NEW.tenant_id;
  ELSIF TG_TABLE_NAME = 'workers' THEN
    lim := pl.max_workers;
    SELECT count(*) INTO used FROM workers WHERE tenant_id = NEW.tenant_id AND status = 'active';
  ELSE
    lim := pl.max_users;
    SELECT count(*) INTO used FROM memberships WHERE tenant_id = NEW.tenant_id AND status = 'active';
  END IF;

  IF lim IS NOT NULL AND used >= lim THEN
    RAISE EXCEPTION 'plan_limit_reached' USING ERRCODE = 'P0001', DETAIL = TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER companies_plan_limit BEFORE INSERT ON client_companies
  FOR EACH ROW EXECUTE FUNCTION app.enforce_plan_limit();
CREATE TRIGGER workers_plan_limit BEFORE INSERT ON workers
  FOR EACH ROW EXECUTE FUNCTION app.enforce_plan_limit();
CREATE TRIGGER memberships_plan_limit BEFORE INSERT OR UPDATE OF status ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.enforce_plan_limit();

-- Uso do próprio tenant (admin da consultoria).
CREATE FUNCTION app.tenant_usage()
RETURNS TABLE (plan_name text, subscription_status text, modules text[],
               companies integer, max_companies integer, workers integer, max_workers integer,
               users integer, max_users integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.name, s.status, p.modules,
    (SELECT count(*)::int FROM client_companies c WHERE c.tenant_id = s.tenant_id), p.max_companies,
    (SELECT count(*)::int FROM workers w WHERE w.tenant_id = s.tenant_id AND w.status = 'active'), p.max_workers,
    (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = s.tenant_id AND m.status = 'active'), p.max_users
  FROM subscriptions s JOIN plans p ON p.id = s.plan_id
  WHERE s.tenant_id = app.current_tenant_id()
    AND s.status IN ('trialing','active','past_due','suspended')
    AND app.member_role() = 'tenant_admin'
$$;

-- Visão do superadmin: só cadastro e CONTAGENS; nenhum dado de domínio.
CREATE FUNCTION app.platform_tenants()
RETURNS TABLE (id uuid, name text, slug text, status text, created_at timestamptz,
               plan_name text, subscription_status text,
               companies integer, workers integer, users integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.name, t.slug, t.status, t.created_at, p.name, s.status,
    (SELECT count(*)::int FROM client_companies c WHERE c.tenant_id = t.id),
    (SELECT count(*)::int FROM workers w WHERE w.tenant_id = t.id AND w.status = 'active'),
    (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active')
  FROM tenants t
  LEFT JOIN subscriptions s ON s.tenant_id = t.id AND s.status IN ('trialing','active','past_due','suspended')
  LEFT JOIN plans p ON p.id = s.plan_id
  WHERE app.is_platform_admin()
  ORDER BY t.name
$$;

GRANT CREATE ON SCHEMA app TO prospecta_rls;
GRANT SELECT ON subscriptions, plans, workers TO prospecta_rls;
GRANT UPDATE (status) ON subscriptions TO prospecta_rls;  -- necessário p/ FOR UPDATE
ALTER FUNCTION app.enforce_plan_limit() OWNER TO prospecta_rls;
ALTER FUNCTION app.tenant_usage()       OWNER TO prospecta_rls;
ALTER FUNCTION app.platform_tenants()   OWNER TO prospecta_rls;
REVOKE CREATE ON SCHEMA app FROM prospecta_rls;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prospecta_app') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO prospecta_app;
  END IF;
END $$;

COMMIT;
