-- P-MFA: the request to reset a lost second factor, and the one question the worker asks about
-- the person: who the identity provider knows them as.
-- Rollback: DROP FUNCTION "second_factor_reset_subject"(uuid, text); REVOKE SELECT
-- ("id","tenant_id","identity_id","deleted_at") ON "users" FROM "pm_identity" (unless another
-- migration has come to rely on it); DROP TABLE "second_factor_reset".
CREATE TABLE "second_factor_reset" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"removal_factor_ids" text[],
	"removal_started" boolean DEFAULT false NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "second_factor_reset_status_valid" CHECK ("second_factor_reset"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "second_factor_reset_failure_code_format" CHECK ("second_factor_reset"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$'),
	CONSTRAINT "second_factor_reset_not_own" CHECK ("second_factor_reset"."requested_by" <> "second_factor_reset"."user_id")
);--> statement-breakpoint
ALTER TABLE "second_factor_reset" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "second_factor_reset" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "second_factor_reset" ADD CONSTRAINT "second_factor_reset_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "second_factor_reset" ADD CONSTRAINT "second_factor_reset_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "second_factor_reset" ADD CONSTRAINT "second_factor_reset_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "second_factor_reset" ADD CONSTRAINT "second_factor_reset_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "second_factor_reset_open_uq" ON "second_factor_reset" USING btree ("tenant_id","user_id") WHERE "second_factor_reset"."status" in ('queued', 'running');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "second_factor_reset" AS PERMISSIVE FOR ALL TO public USING ("second_factor_reset"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("second_factor_reset"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "second_factor_reset" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "lease_token", "lease_until", "expired_leases", "failure_code", "removal_factor_ids", "removal_started", "completed_at") ON "second_factor_reset" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "identity_id", "deleted_at") ON "users" TO "pm_identity";--> statement-breakpoint
CREATE FUNCTION "second_factor_reset_subject"(p_user_id uuid, p_issuer text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
	SELECT i.subject
	  FROM public.users u
	  JOIN public.identity i ON i.identity_id = u.identity_id
	 WHERE u.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND u.id = p_user_id
	   AND u.deleted_at IS NULL
	   AND i.issuer = p_issuer
	   -- For the worker only: a request, which has a person, learns nothing.
	   AND nullif(current_setting('app.principal_keys', true), '') IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "second_factor_reset_subject"(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_identity";--> statement-breakpoint
ALTER FUNCTION "second_factor_reset_subject"(uuid, text) OWNER TO "pm_identity";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_identity";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "second_factor_reset_subject"(uuid, text) TO "pm_app";
