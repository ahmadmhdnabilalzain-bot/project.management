-- M02-8a: transmittals (design 02 §2.8). Three GRT tables and two PRV tables; forward only.
-- Restore: DROP TABLE "distribution_list_members", "distribution_lists",
-- "transmittal_recipients", "transmittal_items", "transmittals" and the four
-- "transmittal_*" functions. Grants of record type 'transmittal' stay and name nothing.
CREATE TABLE "transmittal_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"transmittal_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"revision_ref" text,
	"file_sha256" text NOT NULL,
	CONSTRAINT "transmittal_items_version_uq" UNIQUE("tenant_id","transmittal_id","document_version_id"),
	CONSTRAINT "transmittal_items_sha256_valid" CHECK ("transmittal_items"."file_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "transmittal_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "transmittal_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"transmittal_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"first_viewed_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	CONSTRAINT "transmittal_recipients_once_uq" UNIQUE("tenant_id","transmittal_id","participant_id"),
	CONSTRAINT "transmittal_recipients_kind_valid" CHECK ("transmittal_recipients"."kind" in ('to', 'cc')),
	CONSTRAINT "transmittal_recipients_acknowledged_complete" CHECK (("transmittal_recipients"."acknowledged_at" is null) = ("transmittal_recipients"."acknowledged_by" is null))
);
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "transmittals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"ref" text,
	"purpose" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"origin" text NOT NULL,
	"trigger" text,
	"recipient_org_id" uuid,
	"workflow_step_id" uuid,
	"submittal_revision_id" uuid,
	"drawing_revision_id" uuid,
	"auto_key" text,
	"corrects_transmittal_id" uuid,
	"response_required_by" date,
	"issued_at" timestamp with time zone,
	"issued_by" uuid,
	CONSTRAINT "transmittals_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "transmittals_auto_key_uq" UNIQUE("tenant_id","project_id","auto_key"),
	CONSTRAINT "transmittals_row_version_positive" CHECK ("transmittals"."row_version" >= 1),
	CONSTRAINT "transmittals_purpose_valid" CHECK ("transmittals"."purpose" in ('for_information', 'for_approval', 'for_construction', 'for_record')),
	CONSTRAINT "transmittals_state_valid" CHECK ("transmittals"."state" in ('draft', 'issued', 'void')),
	CONSTRAINT "transmittals_origin_valid" CHECK ("transmittals"."origin" in ('automatic', 'from_list', 'manual')),
	CONSTRAINT "transmittals_trigger_valid" CHECK ("transmittals"."trigger" in ('submit', 'forward', 'return', 'issue_for_construction')),
	CONSTRAINT "transmittals_automatic_complete" CHECK ("transmittals"."origin" <> 'automatic' or ("transmittals"."trigger" is not null
        and "transmittals"."recipient_org_id" is not null and "transmittals"."auto_key" is not null
        and "transmittals"."state" = 'issued')),
	CONSTRAINT "transmittals_by_hand_names_no_hand_off" CHECK ("transmittals"."origin" = 'automatic' or ("transmittals"."trigger" is null
        and "transmittals"."recipient_org_id" is null and "transmittals"."auto_key" is null)),
	CONSTRAINT "transmittals_other_company" CHECK ("transmittals"."recipient_org_id" <> "transmittals"."owner_org_id"),
	CONSTRAINT "transmittals_issued_complete" CHECK (("transmittals"."state" = 'draft') = ("transmittals"."issued_at" is null)
        and ("transmittals"."issued_at" is null) = ("transmittals"."ref" is null))
);
--> statement-breakpoint
ALTER TABLE "transmittals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "transmittal_items" ADD CONSTRAINT "transmittal_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittal_items" ADD CONSTRAINT "transmittal_items_transmittal_fk" FOREIGN KEY ("tenant_id","project_id","transmittal_id") REFERENCES "public"."transmittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" ADD CONSTRAINT "transmittal_recipients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" ADD CONSTRAINT "transmittal_recipients_transmittal_fk" FOREIGN KEY ("tenant_id","project_id","transmittal_id") REFERENCES "public"."transmittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" ADD CONSTRAINT "transmittal_recipients_org_fk" FOREIGN KEY ("tenant_id","org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" ADD CONSTRAINT "transmittal_recipients_acknowledged_by_fk" FOREIGN KEY ("tenant_id","acknowledged_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_recipient_org_fk" FOREIGN KEY ("tenant_id","recipient_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_corrects_fk" FOREIGN KEY ("tenant_id","project_id","corrects_transmittal_id") REFERENCES "public"."transmittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_issued_by_fk" FOREIGN KEY ("tenant_id","issued_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transmittals" ADD CONSTRAINT "transmittals_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "transmittal_items_transmittal_idx" ON "transmittal_items" USING btree ("tenant_id","transmittal_id");
--> statement-breakpoint
CREATE INDEX "transmittal_recipients_transmittal_idx" ON "transmittal_recipients" USING btree ("tenant_id","transmittal_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "transmittals_ref_uq" ON "transmittals" USING btree ("tenant_id","project_id","ref") WHERE "transmittals"."ref" is not null;
--> statement-breakpoint
CREATE INDEX "transmittals_register_idx" ON "transmittals" USING btree ("tenant_id","project_id","created_at","id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "transmittal_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("transmittal_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittal_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("transmittal_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittal_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "transmittal_items" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("transmittal_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "transmittal_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "transmittal_items"."tenant_id"
        and "record_party_grant"."project_id" = "transmittal_items"."project_id"
        and "record_party_grant"."record_type" = 'transmittal'
        and "record_party_grant"."record_id" = "transmittal_items"."transmittal_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("transmittal_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "transmittal_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "transmittal_items"."tenant_id"
        and "record_party_grant"."project_id" = "transmittal_items"."project_id"
        and "record_party_grant"."record_type" = 'transmittal'
        and "record_party_grant"."record_id" = "transmittal_items"."transmittal_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "transmittal_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "transmittal_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "transmittal_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "transmittal_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_items"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_items"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_items"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "transmittal_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_items"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_items"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_items"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "transmittal_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_items"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_items"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_items"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "transmittal_receipt_of_the_recipient" ON "transmittal_recipients" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("transmittal_recipients"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "transmittal_recipients" AS PERMISSIVE FOR ALL TO "pm_app" USING ("transmittal_recipients"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittal_recipients"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("transmittal_recipients"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittal_recipients"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "transmittal_recipients" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("transmittal_recipients"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "transmittal_recipients"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "transmittal_recipients"."tenant_id"
        and "record_party_grant"."project_id" = "transmittal_recipients"."project_id"
        and "record_party_grant"."record_type" = 'transmittal'
        and "record_party_grant"."record_id" = "transmittal_recipients"."transmittal_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("transmittal_recipients"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "transmittal_recipients"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "transmittal_recipients"."tenant_id"
        and "record_party_grant"."project_id" = "transmittal_recipients"."project_id"
        and "record_party_grant"."record_type" = 'transmittal'
        and "record_party_grant"."record_id" = "transmittal_recipients"."transmittal_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "transmittal_recipients" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "transmittal_recipients" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "transmittal_recipients" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "transmittal_recipients" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_recipients"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_recipients"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_recipients"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "transmittal_recipients" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_recipients"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_recipients"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_recipients"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "transmittal_recipients" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittal_recipients"."tenant_id"
      and "record_party_grant"."project_id" = "transmittal_recipients"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittal_recipients"."transmittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "transmittals" AS PERMISSIVE FOR ALL TO "pm_app" USING ("transmittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("transmittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "transmittals" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("transmittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "transmittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "transmittals"."tenant_id"
        and "record_party_grant"."project_id" = "transmittals"."project_id"
        and "record_party_grant"."record_type" = 'transmittal'
        and "record_party_grant"."record_id" = "transmittals"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("transmittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "transmittals" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("transmittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "transmittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "transmittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "transmittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "transmittals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "transmittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittals"."tenant_id"
      and "record_party_grant"."project_id" = "transmittals"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "transmittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittals"."tenant_id"
      and "record_party_grant"."project_id" = "transmittals"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "transmittals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "transmittals"."tenant_id"
      and "record_party_grant"."project_id" = "transmittals"."project_id"
      and "record_party_grant"."record_type" = 'transmittal'
      and "record_party_grant"."record_id" = "transmittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "transmittals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('transmittals'::regclass, 'transmittal');
--> statement-breakpoint
ALTER TABLE "transmittal_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('transmittal_items'::regclass, 'transmittal', 'transmittal_id');
--> statement-breakpoint
ALTER TABLE "transmittal_recipients" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('transmittal_recipients'::regclass, 'transmittal', 'transmittal_id');
--> statement-breakpoint
CREATE TRIGGER "transmittals_bump_row_version" BEFORE UPDATE ON "transmittals"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- The moment of the insert is the database's, so that "in the transaction that made it" can be tested.
CREATE FUNCTION "transmittal_is_made_now"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	NEW.created_at := transaction_timestamp();
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "transmittals_made_now" BEFORE INSERT ON "transmittals"
FOR EACH ROW EXECUTE FUNCTION "transmittal_is_made_now"();
--> statement-breakpoint
-- A sent transmittal is evidence: an automatic one never changes, and another only becomes void.
CREATE FUNCTION "transmittal_keeps_what_was_sent"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.origin = 'automatic' OR OLD.state = 'void' THEN
		RAISE EXCEPTION 'transmittal_is_immutable';
	END IF;
	IF OLD.state = 'issued' AND (NEW.state <> 'void'
		OR to_jsonb(NEW) - '{state,row_version,updated_at,updated_by}'::text[]
			IS DISTINCT FROM to_jsonb(OLD) - '{state,row_version,updated_at,updated_by}'::text[]) THEN
		RAISE EXCEPTION 'transmittal_is_immutable';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "transmittals_keep_what_was_sent" BEFORE UPDATE ON "transmittals"
FOR EACH ROW EXECUTE FUNCTION "transmittal_keeps_what_was_sent"();
--> statement-breakpoint
-- Items and recipients are written by the sender, while the transmittal is a draft or being made.
-- The company addressed holds a grant on the transmittal too, and must add nothing to it.
CREATE FUNCTION "transmittal_part_is_of_the_sender"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.transmittals t
		 WHERE t.tenant_id = NEW.tenant_id AND t.project_id = NEW.project_id
		   AND t.id = NEW.transmittal_id AND t.owner_org_id = v_party
		   AND (t.state = 'draft' OR t.created_at = transaction_timestamp())
	) THEN
		RAISE EXCEPTION 'transmittal_part_is_of_the_sender';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "transmittal_items_of_the_sender" BEFORE INSERT ON "transmittal_items"
FOR EACH ROW EXECUTE FUNCTION "transmittal_part_is_of_the_sender"();
--> statement-breakpoint
CREATE TRIGGER "transmittal_recipients_of_the_sender" BEFORE INSERT ON "transmittal_recipients"
FOR EACH ROW EXECUTE FUNCTION "transmittal_part_is_of_the_sender"();
--> statement-breakpoint
CREATE FUNCTION "transmittal_receipt_is_written_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF (OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at)
		OR (OLD.delivered_at IS NOT NULL AND NEW.delivered_at IS DISTINCT FROM OLD.delivered_at)
		OR (OLD.first_viewed_at IS NOT NULL
			AND NEW.first_viewed_at IS DISTINCT FROM OLD.first_viewed_at)
		OR (OLD.acknowledged_at IS NOT NULL
			AND (NEW.acknowledged_at, NEW.acknowledged_by)
				IS DISTINCT FROM (OLD.acknowledged_at, OLD.acknowledged_by)) THEN
		RAISE EXCEPTION 'transmittal_receipt_is_written_once';
	END IF;
	-- Only the person the request acts for can be recorded as having acknowledged.
	IF NEW.acknowledged_by IS DISTINCT FROM OLD.acknowledged_by AND NOT coalesce(
		'user:' || NEW.acknowledged_by::text
			= ANY (string_to_array(current_setting('app.principal_keys', true), ',')), false) THEN
		RAISE EXCEPTION 'transmittal_acknowledged_by_another';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "transmittal_receipts_written_once" BEFORE UPDATE ON "transmittal_recipients"
FOR EACH ROW EXECUTE FUNCTION "transmittal_receipt_is_written_once"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "transmittals" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("state", "ref", "purpose", "response_required_by", "issued_at", "issued_by", "row_version", "updated_at", "updated_by") ON "transmittals" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "transmittal_items" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "transmittal_recipients" TO "pm_app";
--> statement-breakpoint
-- "sent_at" and "delivered_at" are written later only for a copy that was held back; the trigger
-- above writes each once, and the policy leaves them to the company addressed.
GRANT UPDATE ("sent_at", "delivered_at", "first_viewed_at", "acknowledged_at", "acknowledged_by") ON "transmittal_recipients" TO "pm_app";
--> statement-breakpoint
CREATE POLICY "transmittal_written_by_sender" ON "transmittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("transmittals"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "transmittal_changed_by_sender" ON "transmittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("transmittals"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "transmittal_recipient_starts_unread" ON "transmittal_recipients" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("transmittal_recipients"."first_viewed_at" is null and "transmittal_recipients"."acknowledged_at" is null
        and "transmittal_recipients"."acknowledged_by" is null);
--> statement-breakpoint
-- Distribution lists (class PRV): only the company that made one reads or writes it.
CREATE TABLE "distribution_lists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"doc_types" text[] NOT NULL,
	"disciplines" text[] NOT NULL,
	"purpose_default" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "distribution_lists_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "distribution_lists_owner_uq" UNIQUE("tenant_id","owner_org_id","id"),
	CONSTRAINT "distribution_lists_name_length" CHECK (char_length("distribution_lists"."name") between 1 and 120),
	CONSTRAINT "distribution_lists_doc_types_valid" CHECK ("distribution_lists"."doc_types" <@ array['drawing_revision', 'submittal_revision']::text[]),
	CONSTRAINT "distribution_lists_purpose_valid" CHECK ("distribution_lists"."purpose_default" in ('for_information', 'for_approval', 'for_construction', 'for_record'))
);
--> statement-breakpoint
CREATE TABLE "distribution_list_members" (
	"list_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "distribution_list_members_pk" PRIMARY KEY("tenant_id","list_id","participant_id"),
	CONSTRAINT "distribution_list_members_kind_valid" CHECK ("distribution_list_members"."kind" in ('to', 'cc'))
);
--> statement-breakpoint
ALTER TABLE "distribution_lists" ADD CONSTRAINT "distribution_lists_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "distribution_lists" ADD CONSTRAINT "distribution_lists_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "distribution_lists" ADD CONSTRAINT "distribution_lists_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "distribution_list_members" ADD CONSTRAINT "distribution_list_members_list_fk" FOREIGN KEY ("tenant_id","owner_org_id","list_id") REFERENCES "public"."distribution_lists"("tenant_id","owner_org_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "distribution_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "distribution_lists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "distribution_lists" AS PERMISSIVE FOR ALL TO "pm_app" USING ("distribution_lists"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "distribution_lists"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("distribution_lists"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "distribution_lists"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "distribution_lists" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("distribution_lists"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("distribution_lists"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "distribution_list_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "distribution_list_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "distribution_list_members" AS PERMISSIVE FOR ALL TO "pm_app" USING ("distribution_list_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "distribution_list_members"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("distribution_list_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "distribution_list_members"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "distribution_list_members" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("distribution_list_members"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("distribution_list_members"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "distribution_lists" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("name", "doc_types", "disciplines", "purpose_default", "row_version", "updated_at", "updated_by", "retired_at") ON "distribution_lists" TO "pm_app";
--> statement-breakpoint
-- The members are replaced with the list; the transmittal made from them keeps its own.
GRANT SELECT, INSERT, DELETE ON "distribution_list_members" TO "pm_app";
