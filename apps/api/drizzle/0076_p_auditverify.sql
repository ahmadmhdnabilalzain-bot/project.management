-- P-AUDITVERIFY: the login of the worker's daily audit verification (threat model D-09, ADR-0019
-- Amendment 3). pm_auditor reads the audit log, under the same tenant policy as everyone, and asks
-- which tenant the installation holds. It can write nothing. The role comes from the role script
-- (infra/docker/postgres/init/01-roles.sql, infra/neon/01-app-roles.sql): run it again before this
-- migration. No row changes. Rollback: REVOKE both grants.
GRANT SELECT ON "audit_event" TO "pm_auditor";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_tenant_id"() TO "pm_auditor";
