-- Audit rows of private records (docs/design/audit-private-rows.md). Additive: two nullable
-- columns, so no row changes and no hash changes. Rollback: drop the policy, the functions and
-- the table; leave the columns, which the hash of any private row covers.
ALTER TABLE "audit_event" ADD COLUMN "private_org_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "release_key" uuid;--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_release_needs_owner" CHECK ("audit_event"."release_key" is null or "audit_event"."private_org_id" is not null);--> statement-breakpoint
CREATE TABLE "audit_release" (
	"tenant_id" uuid NOT NULL,
	"release_key" uuid NOT NULL,
	"released_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_release_tenant_id_release_key_pk" PRIMARY KEY("tenant_id","release_key")
);--> statement-breakpoint
ALTER TABLE "audit_release" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_release" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "audit_release" AS PERMISSIVE FOR SELECT TO public USING ("audit_release"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "audit_release" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON "audit_release" TO "pm_app";--> statement-breakpoint
CREATE POLICY "private_rows" ON "audit_event" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "audit_event"."private_org_id" is null then true when "audit_event"."private_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (select 1 from audit_release r where r.tenant_id = "audit_event"."tenant_id" and r.release_key = "audit_event"."release_key") end);--> statement-breakpoint
-- The chain's head and links, over hidden rows too: a position and a digest of the caller's own
-- tenant, nothing else.
CREATE FUNCTION public.audit_chain_head() RETURNS TABLE (seq bigint, hash text)
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT e.seq, e.hash::text FROM public.audit_event e
   WHERE e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
   ORDER BY e.seq DESC LIMIT 1
$$;
--> statement-breakpoint
CREATE FUNCTION public.audit_chain_hash(p_seq bigint) RETURNS text
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT e.hash::text FROM public.audit_event e
   WHERE e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid AND e.seq = p_seq
$$;
--> statement-breakpoint
GRANT SELECT ("tenant_id", "seq", "hash") ON "audit_event" TO "pm_seal";--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_chain_head() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_chain_hash(bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_chain_head() TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_chain_hash(bigint) TO "pm_app";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.audit_chain_head() OWNER TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.audit_chain_hash(bigint) OWNER TO "pm_seal";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";
