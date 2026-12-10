BEGIN;
DROP TRIGGER IF EXISTS companies_plan_limit ON client_companies;
DROP TRIGGER IF EXISTS workers_plan_limit ON workers;
DROP TRIGGER IF EXISTS memberships_plan_limit ON memberships;
DROP FUNCTION IF EXISTS app.enforce_plan_limit(), app.tenant_usage(), app.platform_tenants();
COMMIT;
