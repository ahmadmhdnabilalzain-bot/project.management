-- P-KEYS part 3 (ADR-0019 D5.2): an escrow copy of every person data key, on the key's own row.
-- Rollback: drop the constraint and the two columns. Nothing else reads them.
ALTER TABLE "person_data_key" ADD COLUMN "escrow_key_id" text;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD COLUMN "escrow_wrapped_key" bytea;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_escrow" CHECK (("person_data_key"."escrow_wrapped_key" is null) = ("person_data_key"."escrow_key_id" is null)
  and ("person_data_key"."destroyed_at" is null or "person_data_key"."escrow_wrapped_key" is null));--> statement-breakpoint
GRANT UPDATE ("escrow_key_id", "escrow_wrapped_key") ON "person_data_key" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "key_canary" (
	"tenant_id" uuid PRIMARY KEY NOT NULL REFERENCES "tenants"("id") ON DELETE restrict,
	"envelope" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "key_canary" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_canary" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_canary" AS PERMISSIVE FOR ALL TO "pm_app" USING ("key_canary"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_canary"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "key_canary" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON "key_canary" TO "pm_app";
