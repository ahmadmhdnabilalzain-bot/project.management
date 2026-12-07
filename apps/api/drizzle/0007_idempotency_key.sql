-- Platform idempotency store and optimistic-concurrency counters (docs/api/conventions.md
-- sections 4 and 5, leader rulings R2 and R6).
-- Prerequisite: roles `pm_app` and `pm_migrator` exist (infra/docker/postgres/init/01-roles.sql);
-- `tenants`, `users` and the project-structure tables exist (0001 to 0003).
-- Adds: `idempotency_key` (class TEN, scope tenant + tenant-scoped user + key), the generic
-- trigger function `bump_row_version`, and `row_version` on `wbs_nodes` and `location_nodes`.
-- Rollback/restore: drop triggers `wbs_nodes_bump_row_version` and `location_nodes_bump_row_version`,
-- drop column `row_version` from both tables, drop function `bump_row_version`, then drop table
-- `idempotency_key` and function `idempotency_key_require_response`. Stored responses are only
-- replay data: dropping them makes retries of already-committed requests run again, so drain
-- or pause clients first. No data in other tables depends on them.

CREATE TABLE "idempotency_key" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"response_status" smallint,
	"response_headers" jsonb,
	"response_body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_key_pk" PRIMARY KEY("tenant_id","user_id","key"),
	CONSTRAINT "idempotency_key_key_format" CHECK ("idempotency_key"."key" ~ '^[A-Za-z0-9._~-]{8,64}$'),
	CONSTRAINT "idempotency_key_fingerprint_format" CHECK ("idempotency_key"."request_fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "idempotency_key_status_2xx" CHECK ("idempotency_key"."response_status" is null or "idempotency_key"."response_status" between 200 and 299),
	CONSTRAINT "idempotency_key_response_complete" CHECK (("idempotency_key"."response_status" is null) = ("idempotency_key"."response_headers" is null)),
	CONSTRAINT "idempotency_key_body_size" CHECK ("idempotency_key"."response_body" is null or pg_column_size("idempotency_key"."response_body") <= 131072),
	CONSTRAINT "idempotency_key_expiry_after_creation" CHECK ("idempotency_key"."expires_at" > "idempotency_key"."created_at")
);
--> statement-breakpoint
ALTER TABLE "idempotency_key" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "idempotency_key" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "location_nodes" ADD COLUMN "row_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "wbs_nodes" ADD COLUMN "row_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idempotency_key_expires_at_idx" ON "idempotency_key" USING btree ("tenant_id","expires_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "idempotency_key" AS PERMISSIVE FOR ALL TO "pm_app" USING ("idempotency_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("idempotency_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "idempotency_key" FROM PUBLIC;--> statement-breakpoint
-- Insert (claim), read (replay), update (record the response, take over an expired row) and
-- delete (purge). Every statement is confined to the bound tenant by the policy above.
GRANT SELECT, INSERT, UPDATE, DELETE ON "idempotency_key" TO "pm_app";--> statement-breakpoint
-- A key row exists only for committed work (conventions section 4.3: there is no in-progress
-- state). The claim row is inserted without its response and completed before commit; this
-- deferred trigger makes a commit without a recorded response impossible. It re-reads the row
-- instead of trusting NEW, because the claim is inserted and then updated in one transaction.
CREATE FUNCTION "idempotency_key_require_response"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.idempotency_key k
    WHERE k.tenant_id = NEW.tenant_id AND k.user_id = NEW.user_id AND k.key = NEW.key
      AND k.response_status IS NULL
  ) THEN
    RAISE EXCEPTION 'idempotency_key row would commit without a recorded response'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'idempotency_key_response_recorded';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "idempotency_key_response_recorded"
  AFTER INSERT OR UPDATE ON "idempotency_key"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "idempotency_key_require_response"();--> statement-breakpoint
-- Optimistic concurrency (conventions section 5): `row_version` grows by exactly 1 on every
-- UPDATE, whatever statement does it (rename, subtree shift, archive). A client-supplied value
-- is overwritten, so a writer cannot skip or reuse a version. Reusable by every versioned table.
CREATE FUNCTION "bump_row_version"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "wbs_nodes_bump_row_version" BEFORE UPDATE ON "wbs_nodes"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "location_nodes_bump_row_version" BEFORE UPDATE ON "location_nodes"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
