-- Readiness checks need to read the applied-migration list. Read-only.
GRANT SELECT ON schema_migrations TO vl_app;
