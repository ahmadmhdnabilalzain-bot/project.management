-- Rounds submitted before items were reviewed have no approval and nobody could decide them: they
-- are closed undecided and their items go back to their providers, who submit them again.
-- Rollback: drop closeout_due_request, closeout_item_reopening, closeout_waiver, the four triggers
-- and their functions, closeout_item.waiver_id and the two review columns of closeout_item_round.
-- Rounds the upgrade withdrew stay withdrawn unless they are set to 'pending' again first.
ALTER TABLE "closeout_item_round" ADD COLUMN "review_instance_id" uuid;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD COLUMN "review_cycle" integer;--> statement-breakpoint
ALTER TABLE "closeout_item_round" DROP CONSTRAINT "closeout_item_round_outcome_valid";--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD CONSTRAINT "closeout_item_round_outcome_valid" CHECK ("closeout_item_round"."outcome" in ('pending', 'accepted', 'returned', 'withdrawn'));--> statement-breakpoint
-- The owner of a table under forced row security sees no row unless it is lifted.
ALTER TABLE "closeout_item" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_round" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "closeout_item" SET "status" = 'draft', "updated_at" = now() WHERE "status" = 'in_review';--> statement-breakpoint
UPDATE "closeout_item_round" SET "review_instance_id" = '00000000-0000-0000-0000-000000000000', "review_cycle" = 0, "outcome" = 'withdrawn', "decided_at" = now() WHERE "review_instance_id" IS NULL;--> statement-breakpoint
ALTER TABLE "closeout_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_round" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ALTER COLUMN "review_instance_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ALTER COLUMN "review_cycle" SET NOT NULL;--> statement-breakpoint
CREATE TABLE "closeout_waiver" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_org_id" uuid NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"review_instance_id" uuid,
	CONSTRAINT "closeout_waiver_outcome_valid" CHECK ("closeout_waiver"."outcome" in ('pending', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "closeout_waiver_reason_present" CHECK (btrim("closeout_waiver"."reason") <> '')
);
--> statement-breakpoint
ALTER TABLE "closeout_waiver" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_waiver" ADD CONSTRAINT "closeout_waiver_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_waiver" ADD CONSTRAINT "closeout_waiver_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_waiver" ADD CONSTRAINT "closeout_waiver_company_fk" FOREIGN KEY ("tenant_id","requested_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "closeout_waiver_item_idx" ON "closeout_waiver" USING btree ("tenant_id","project_id","item_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_waiver" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_waiver"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_waiver"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_waiver"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_waiver"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_waiver" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_waiver" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_waiver" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "closeout_waiver" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "closeout_waiver" TO "pm_app";--> statement-breakpoint
CREATE UNIQUE INDEX "closeout_waiver_one_pending_uq" ON "closeout_waiver" USING btree ("tenant_id","item_id") WHERE "closeout_waiver"."outcome" = 'pending';--> statement-breakpoint
GRANT UPDATE ("outcome", "decided_at", "review_instance_id") ON "closeout_waiver" TO "pm_app";--> statement-breakpoint
CREATE TABLE "closeout_item_reopening" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"round_no" integer NOT NULL,
	"reason" text NOT NULL,
	"reopened_by" uuid NOT NULL,
	"reopened_org_id" uuid NOT NULL,
	"reopened_at" timestamp with time zone NOT NULL,
	CONSTRAINT "closeout_item_reopening_reason_present" CHECK (btrim("closeout_item_reopening"."reason") <> '')
);
--> statement-breakpoint
ALTER TABLE "closeout_item_reopening" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_reopening" ADD CONSTRAINT "closeout_item_reopening_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_reopening" ADD CONSTRAINT "closeout_item_reopening_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_reopening" ADD CONSTRAINT "closeout_item_reopening_company_fk" FOREIGN KEY ("tenant_id","reopened_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "closeout_item_reopening_item_idx" ON "closeout_item_reopening" USING btree ("tenant_id","project_id","item_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_item_reopening" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_item_reopening"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_reopening"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_item_reopening"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_reopening"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_item_reopening" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_item_reopening" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_item_reopening" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "closeout_item_reopening" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "closeout_item_reopening" TO "pm_app";--> statement-breakpoint
ALTER TABLE "closeout_item" ADD COLUMN "waiver_id" uuid;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_waived_by_waiver" CHECK ("closeout_item"."status" <> 'waived' or "closeout_item"."waiver_id" is not null);--> statement-breakpoint
GRANT UPDATE ("waiver_id") ON "closeout_item" TO "pm_app";--> statement-breakpoint
-- A waived item is final. An accepted item only ever becomes reopened, with nothing else changed.
CREATE FUNCTION "closeout_item_keep_accepted"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'waived' THEN
    RAISE EXCEPTION 'a waived close-out item is not changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'reopened'
     OR (to_jsonb(NEW) - 'status' - 'updated_by' - 'updated_at' - 'row_version')
        <> (to_jsonb(OLD) - 'status' - 'updated_by' - 'updated_at' - 'row_version') THEN
    RAISE EXCEPTION 'an accepted close-out item is only reopened' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "closeout_item_keep_accepted" BEFORE UPDATE ON "closeout_item"
FOR EACH ROW WHEN (OLD.status IN ('accepted', 'waived'))
EXECUTE FUNCTION "closeout_item_keep_accepted"();--> statement-breakpoint
-- A decided round or waiver is history.
CREATE FUNCTION "closeout_keep_decision"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'a decided close-out record is not changed' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "closeout_item_round_keep_decision" BEFORE UPDATE ON "closeout_item_round"
FOR EACH ROW WHEN (OLD.outcome <> 'pending') EXECUTE FUNCTION "closeout_keep_decision"();--> statement-breakpoint
CREATE TRIGGER "closeout_waiver_keep_decision" BEFORE UPDATE ON "closeout_waiver"
FOR EACH ROW WHEN (OLD.outcome <> 'pending') EXECUTE FUNCTION "closeout_keep_decision"();
--> statement-breakpoint
CREATE TABLE "closeout_due_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_org_id" uuid NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"review_instance_id" uuid,
	CONSTRAINT "closeout_due_request_outcome_valid" CHECK ("closeout_due_request"."outcome" in ('pending', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "closeout_due_request_reason_present" CHECK (btrim("closeout_due_request"."reason") <> '')
);
--> statement-breakpoint
ALTER TABLE "closeout_due_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_due_request" ADD CONSTRAINT "closeout_due_request_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_due_request" ADD CONSTRAINT "closeout_due_request_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_due_request" ADD CONSTRAINT "closeout_due_request_company_fk" FOREIGN KEY ("tenant_id","requested_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "closeout_due_request_item_idx" ON "closeout_due_request" USING btree ("tenant_id","project_id","item_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_due_request" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_due_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_due_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_due_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_due_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_due_request" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_due_request" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_due_request" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "closeout_due_request" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "closeout_due_request" TO "pm_app";--> statement-breakpoint
CREATE UNIQUE INDEX "closeout_due_request_one_pending_uq" ON "closeout_due_request" USING btree ("tenant_id","item_id") WHERE "closeout_due_request"."outcome" = 'pending';--> statement-breakpoint
GRANT UPDATE ("outcome", "decided_at", "review_instance_id") ON "closeout_due_request" TO "pm_app";--> statement-breakpoint
CREATE TRIGGER "closeout_due_request_keep_decision" BEFORE UPDATE ON "closeout_due_request"
FOR EACH ROW WHEN (OLD.outcome <> 'pending') EXECUTE FUNCTION "closeout_keep_decision"();
