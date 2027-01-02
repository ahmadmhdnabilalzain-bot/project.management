-- Starting an opening and confirming it (design tender.md 4.6 steps 2 and 3). Nothing here opens a
-- bid. Restore: drop the trigger, its function and the two tables.
CREATE TABLE "tender_openings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"envelope_kind" text NOT NULL,
	"status" text DEFAULT 'awaiting' NOT NULL,
	"scheduled_for" timestamp (3) with time zone,
	"opened_at" timestamp (3) with time zone,
	"quorum_required" integer DEFAULT 2 NOT NULL,
	"reason" text,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tender_openings_kind_uq" UNIQUE("tenant_id","tender_id","envelope_kind"),
	CONSTRAINT "tender_openings_tender_id_uq" UNIQUE("tenant_id","tender_id","id"),
	CONSTRAINT "tender_openings_kind_valid" CHECK ("tender_openings"."envelope_kind" in ('single', 'technical', 'commercial')),
	CONSTRAINT "tender_openings_status_valid" CHECK ("tender_openings"."status" in ('awaiting', 'opened')),
	CONSTRAINT "tender_openings_quorum_two" CHECK ("tender_openings"."quorum_required" >= 2),
	CONSTRAINT "tender_openings_opened_at" CHECK (("tender_openings"."status" = 'opened') = ("tender_openings"."opened_at" is not null)),
	CONSTRAINT "tender_openings_reason_length" CHECK (char_length("tender_openings"."reason") between 1 and 500)
);--> statement-breakpoint
ALTER TABLE "tender_openings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_openings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tender_opening_confirmations" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"opening_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"tender_party_role" text NOT NULL,
	"confirmed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tender_opening_confirmations_pk" PRIMARY KEY("tenant_id","opening_id","user_id")
);--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_openings" ADD CONSTRAINT "tender_openings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" ADD CONSTRAINT "tender_opening_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_openings" ADD CONSTRAINT "tender_openings_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" ADD CONSTRAINT "tender_opening_confirmations_opening_fk" FOREIGN KEY ("tenant_id","tender_id","opening_id") REFERENCES "public"."tender_openings"("tenant_id","tender_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" ADD CONSTRAINT "tender_opening_confirmations_party_fk" FOREIGN KEY ("tenant_id","tender_id","participant_id","tender_party_role") REFERENCES "public"."tender_party"("tenant_id","tender_id","participant_id","role") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_openings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_openings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_openings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_openings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_openings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_openings" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_openings"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_openings" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_openings"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_openings" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_openings"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_opening_confirmations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_opening_confirmations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_confirmations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_opening_confirmations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_confirmations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_opening_confirmations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_opening_confirmations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_opening_confirmations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_opening_confirmations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_opening_confirmations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_opening_confirmations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
-- A confirmation is given by the company of the transaction, never in another's name.
CREATE POLICY "own_confirmation" ON "tender_opening_confirmations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("tender_opening_confirmations"."participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "tender_openings", "tender_opening_confirmations" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON "tender_openings" TO "pm_app";--> statement-breakpoint
GRANT INSERT ("id", "tenant_id", "project_id", "tender_id", "envelope_kind", "scheduled_for", "quorum_required", "requested_by") ON "tender_openings" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("reason", "scheduled_for") ON "tender_openings" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "tender_opening_confirmations" TO "pm_app";--> statement-breakpoint
-- Only a closed tender is opened, in the kind its envelopes call for.
CREATE FUNCTION public.tender_openings_on_closed() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tenders t
     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.status = 'closed'
       AND (t.envelope_mode = 'single') = (NEW.envelope_kind = 'single')
  ) THEN
    RAISE EXCEPTION 'this tender is not open for that opening' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_openings_on_closed() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "tender_openings_on_closed" BEFORE INSERT ON "tender_openings"
  FOR EACH ROW EXECUTE FUNCTION public.tender_openings_on_closed();
