#!/usr/bin/env bash
# Gerencia o banco de DESENVOLVIMENTO. Não use em produção.
#   ADMIN_URL  conexão de superusuário local (padrão: postgres@localhost:5432)
#   DB_NAME    nome do banco (padrão: prospecta)
#   APP_PASSWORD / OWNER_PASSWORD  senhas dos papéis de dev
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN_URL=${ADMIN_URL:-postgres://postgres@localhost:5432/postgres}
DB_NAME=${DB_NAME:-prospecta}
APP_PASSWORD=${APP_PASSWORD:-dev-app}
OWNER_PASSWORD=${OWNER_PASSWORD:-dev-owner}
DB_URL="${ADMIN_URL%/*}/$DB_NAME"
psqlq() { psql -v ON_ERROR_STOP=1 -q "$@"; }

case "${1:-}" in
  up)
    psqlq "$ADMIN_URL" <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='prospecta_owner') THEN
    CREATE ROLE prospecta_owner LOGIN PASSWORD '$OWNER_PASSWORD' NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='prospecta_rls') THEN
    CREATE ROLE prospecta_rls NOLOGIN BYPASSRLS;
  END IF;
  GRANT prospecta_rls TO prospecta_owner;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='prospecta_app') THEN
    CREATE ROLE prospecta_app LOGIN PASSWORD '$APP_PASSWORD' NOSUPERUSER NOBYPASSRLS NOINHERIT;
  END IF;
END \$\$;
SQL
    psql "$ADMIN_URL" -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
      || psqlq "$ADMIN_URL" -c "CREATE DATABASE $DB_NAME OWNER prospecta_owner"
    psqlq "$DB_URL" -c "CREATE TABLE IF NOT EXISTS public.schema_migrations(version text PRIMARY KEY, applied_at timestamptz DEFAULT now()); ALTER TABLE public.schema_migrations OWNER TO prospecta_owner; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO prospecta_owner;"
    for f in db/migrations/*.up.sql; do
      v=$(basename "$f" .up.sql)
      if ! psql "$DB_URL" -tAc "SELECT 1 FROM schema_migrations WHERE version='$v'" | grep -q 1; then
        echo "aplicando $v"
        psqlq "$DB_URL" -c "SET ROLE prospecta_owner" -f "$f"
        psqlq "$DB_URL" -c "INSERT INTO schema_migrations(version) VALUES ('$v')"
      fi
    done ;;
  down)
    v=$(psql "$DB_URL" -tAc "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
    [ -z "$v" ] && { echo "nada a reverter"; exit 0; }
    echo "revertendo $v"
    psqlq "$DB_URL" -c "SET ROLE prospecta_owner" -f "db/migrations/$v.down.sql"
    psqlq "$DB_URL" -c "DELETE FROM schema_migrations WHERE version='$v'" ;;
  seed)
    # Superusuário local ignora RLS somente para carregar dados fictícios.
    psqlq "$DB_URL" -f db/seed.dev.sql ;;
  *) echo "uso: $0 up|down|seed"; exit 1 ;;
esac
