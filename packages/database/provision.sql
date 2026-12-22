\getenv app_password APP_PASSWORD
\getenv migration_password MIGRATION_PASSWORD
BEGIN;
CREATE ROLE matka_app LOGIN PASSWORD :'app_password';
CREATE ROLE matka_migrate LOGIN PASSWORD :'migration_password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO matka_migrate;
GRANT USAGE ON SCHEMA public TO matka_app;
COMMIT;
