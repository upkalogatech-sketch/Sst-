-- Reverte 001. DESTRUTIVO: apaga todas as tabelas do núcleo. Faça backup antes.
BEGIN;
DROP TABLE IF EXISTS audit_logs, workers, establishments, user_company_scopes,
  client_companies, subscriptions, memberships, users, tenants, plans CASCADE;
DROP SCHEMA IF EXISTS app CASCADE;
COMMIT;
