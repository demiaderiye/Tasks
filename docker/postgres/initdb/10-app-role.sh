#!/bin/sh
# Creates the API's own login role and hands it the application database.
#
# Why: the image's POSTGRES_USER is the cluster's bootstrap superuser. The API connects
# as TASK_APP_DB_USER instead, which owns only the application database (so migrations
# can create and alter its tables) and has no superuser, role or replication rights.
# CREATEDB is kept because pytest-django creates and drops its test database.
#
# Runs automatically when the container initializes an empty volume. Idempotent, so it
# is also the one-time upgrade for an existing volume and the fix-up after a pg_restore
# made as the admin (docs/development.md):
#   docker compose exec db sh /docker-entrypoint-initdb.d/10-app-role.sh
#
# No `set -u` or `exit`: the image's entrypoint sources this file when it is not
# executable, and both would leak into the entrypoint's own shell.

: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}" "${TASK_APP_DB_USER:?}"
: "${TASK_APP_DB_PASSWORD:?Set TASK_APP_DB_PASSWORD (see .env.example)}"

# Values are read with \getenv rather than -v so the password never appears in the
# process list; :'x' / :"x" interpolation quotes them as literals / identifiers.
psql -v ON_ERROR_STOP=1 --no-psqlrc --quiet \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_user TASK_APP_DB_USER
\getenv app_password TASK_APP_DB_PASSWORD
\getenv app_db POSTGRES_DB

SELECT format('CREATE ROLE %I', :'app_user')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'app_user') \gexec

ALTER ROLE :"app_user" WITH LOGIN NOSUPERUSER NOCREATEROLE CREATEDB NOREPLICATION
    NOBYPASSRLS PASSWORD :'app_password';

-- PostgreSQL 15+ gives the database owner the public schema (pg_database_owner).
ALTER DATABASE :"app_db" OWNER TO :"app_user";

-- Objects created earlier by another role (an existing volume, or a restore made as the
-- admin) move to the app role so later migrations can alter them. Identity and serial
-- sequences follow their table; extension members stay with the extension.
SELECT format(
           'ALTER %s %I.%I OWNER TO %I',
           CASE c.relkind
               WHEN 'S' THEN 'SEQUENCE'
               WHEN 'v' THEN 'VIEW'
               WHEN 'm' THEN 'MATERIALIZED VIEW'
               WHEN 'f' THEN 'FOREIGN TABLE'
               ELSE 'TABLE'
           END,
           n.nspname, c.relname, :'app_user')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  AND c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = :'app_user')
  AND NOT EXISTS (
      SELECT FROM pg_depend d
      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
        AND d.deptype IN ('a', 'i', 'e'))
ORDER BY c.relkind = 'S', c.relname \gexec
SQL
