-- M02-14: instructions, letters and memos (`docs/design/correspondence.md`). One GRT table;
-- forward only. Restore: DROP TABLE "correspondence"; DROP FUNCTION "correspondence_keeps_its_course"().
-- Grants of record type 'correspondence' stay and name nothing.
CREATE TABLE "correspondence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"kind" text NOT NULL,
	"ref" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"lang" text NOT NULL,
	"discipline_code" text,
	"location_node_id" uuid,
	"addressed_org_id" uuid NOT NULL,
	"copy_org_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"replies_to_id" uuid,
	"your_reference" text,
	"reply_by" date,
	"contractual_notice" boolean DEFAULT false NOT NULL,
	"notice_clause" text,
	"state" text DEFAULT 'draft' NOT NULL,
	"sent_at" timestamp with time zone,
	"acknowledge_by" date,
	"first_viewed_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"cost_effect" boolean,
	"time_effect" boolean,
	"closed_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "correspondence_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "correspondence_row_version_positive" CHECK ("correspondence"."row_version" >= 1),
	CONSTRAINT "correspondence_kind_valid" CHECK ("correspondence"."kind" in ('engineer_instruction', 'architect_instruction', 'letter', 'memo')),
	CONSTRAINT "correspondence_state_valid" CHECK ("correspondence"."state" in ('draft', 'sent', 'acknowledged', 'replied', 'closed', 'voided')),
	CONSTRAINT "correspondence_lang_valid" CHECK ("correspondence"."lang" in ('en', 'ar')),
	CONSTRAINT "correspondence_discipline_code_valid" CHECK ("correspondence"."discipline_code" ~ '^[A-Z0-9]{1,10}$'),
	CONSTRAINT "correspondence_other_company" CHECK ("correspondence"."addressed_org_id" <> "correspondence"."owner_org_id"),
	CONSTRAINT "correspondence_instruction_has_discipline" CHECK (not ("correspondence"."kind" in ('engineer_instruction', 'architect_instruction')) or "correspondence"."discipline_code" is not null),
	CONSTRAINT "correspondence_sent_complete" CHECK (("correspondence"."state" = 'draft') = ("correspondence"."sent_at" is null)
        and ("correspondence"."sent_at" is null) = ("correspondence"."ref" is null)
        and ("correspondence"."sent_at" is null) = ("correspondence"."acknowledge_by" is null)),
	CONSTRAINT "correspondence_acknowledged_complete" CHECK (("correspondence"."acknowledged_at" is null) = ("correspondence"."acknowledged_by" is null)
        and ("correspondence"."state" not in ('acknowledged', 'replied', 'closed')
          or "correspondence"."acknowledged_at" is not null)),
	CONSTRAINT "correspondence_effect_complete" CHECK (("correspondence"."cost_effect" is null) = ("correspondence"."time_effect" is null)
        and ("correspondence"."cost_effect" is null or "correspondence"."kind" in ('engineer_instruction', 'architect_instruction')))
);
--> statement-breakpoint
ALTER TABLE "correspondence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_addressed_org_fk" FOREIGN KEY ("tenant_id","addressed_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_replies_to_fk" FOREIGN KEY ("tenant_id","project_id","replies_to_id") REFERENCES "public"."correspondence"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_acknowledged_by_fk" FOREIGN KEY ("tenant_id","acknowledged_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_ref_uq" ON "correspondence" USING btree ("tenant_id","project_id","ref") WHERE "correspondence"."ref" is not null;--> statement-breakpoint
CREATE INDEX "correspondence_log_idx" ON "correspondence" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "correspondence_thread_idx" ON "correspondence" USING btree ("tenant_id","project_id","replies_to_id") WHERE "correspondence"."replies_to_id" is not null;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "correspondence" AS PERMISSIVE FOR ALL TO "pm_app" USING ("correspondence"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "correspondence"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("correspondence"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "correspondence"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "correspondence" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("correspondence"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "correspondence"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "correspondence"."tenant_id"
        and "record_party_grant"."project_id" = "correspondence"."project_id"
        and "record_party_grant"."record_type" = 'correspondence'
        and "record_party_grant"."record_id" = "correspondence"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("correspondence"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "correspondence"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "correspondence" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("correspondence"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "correspondence"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "correspondence" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "correspondence" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "correspondence" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "correspondence" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "correspondence"."tenant_id"
      and "record_party_grant"."project_id" = "correspondence"."project_id"
      and "record_party_grant"."record_type" = 'correspondence'
      and "record_party_grant"."record_id" = "correspondence"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "correspondence" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "correspondence"."tenant_id"
      and "record_party_grant"."project_id" = "correspondence"."project_id"
      and "record_party_grant"."record_type" = 'correspondence'
      and "record_party_grant"."record_id" = "correspondence"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "correspondence" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "correspondence"."tenant_id"
      and "record_party_grant"."project_id" = "correspondence"."project_id"
      and "record_party_grant"."record_type" = 'correspondence'
      and "record_party_grant"."record_id" = "correspondence"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
ALTER TABLE "correspondence" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('correspondence'::regclass, 'correspondence');--> statement-breakpoint
CREATE TRIGGER "correspondence_bump_row_version" BEFORE UPDATE ON "correspondence"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
-- The course of a record, whatever code writes the row: drafted by its writer, fixed once sent,
-- and moved only by the company whose step it is. Who may read is row security's business.
CREATE FUNCTION "correspondence_keeps_its_course"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_is_writer boolean;
	v_is_recipient boolean;
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NOT coalesce(NEW.state = 'draft' AND NEW.owner_org_id = v_party, false)
			OR num_nonnulls(NEW.first_viewed_at, NEW.acknowledged_at, NEW.acknowledged_by,
				NEW.cost_effect, NEW.time_effect, NEW.closed_at, NEW.void_reason) > 0 THEN
			RAISE EXCEPTION 'a record starts as a draft of the company that writes it' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	v_is_writer := coalesce(v_party = OLD.owner_org_id, false);
	v_is_recipient := coalesce(v_party = OLD.addressed_org_id, false);
	IF OLD.state IN ('closed', 'voided') THEN
		RAISE EXCEPTION 'a closed or withdrawn record cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.id, NEW.tenant_id, NEW.project_id, NEW.owner_org_id, NEW.kind, NEW.created_at, NEW.created_by)
		IS DISTINCT FROM ROW(OLD.id, OLD.tenant_id, OLD.project_id, OLD.owner_org_id, OLD.kind, OLD.created_at, OLD.created_by) THEN
		RAISE EXCEPTION 'what a record is and whose it is cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.state = 'draft' THEN
		IF NOT v_is_writer OR NEW.state NOT IN ('draft', 'sent')
			OR num_nonnulls(NEW.first_viewed_at, NEW.acknowledged_at, NEW.acknowledged_by,
				NEW.cost_effect, NEW.time_effect, NEW.closed_at, NEW.void_reason) > 0 THEN
			RAISE EXCEPTION 'a draft is changed and sent by its writer alone' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	IF ROW(NEW.subject, NEW.body, NEW.lang, NEW.discipline_code, NEW.location_node_id,
			NEW.addressed_org_id, NEW.copy_org_ids, NEW.replies_to_id, NEW.your_reference,
			NEW.reply_by, NEW.contractual_notice, NEW.notice_clause, NEW.ref, NEW.sent_at,
			NEW.acknowledge_by)
		IS DISTINCT FROM ROW(OLD.subject, OLD.body, OLD.lang, OLD.discipline_code,
			OLD.location_node_id, OLD.addressed_org_id, OLD.copy_org_ids, OLD.replies_to_id,
			OLD.your_reference, OLD.reply_by, OLD.contractual_notice, OLD.notice_clause, OLD.ref,
			OLD.sent_at, OLD.acknowledge_by) THEN
		RAISE EXCEPTION 'what was sent cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.state IS DISTINCT FROM OLD.state AND NOT coalesce(
			(v_is_recipient AND OLD.state = 'sent' AND NEW.state IN ('acknowledged', 'replied'))
			OR (v_is_recipient AND OLD.state = 'acknowledged' AND NEW.state = 'replied')
			OR (v_is_writer AND OLD.state IN ('acknowledged', 'replied') AND NEW.state = 'closed')
			OR (v_is_writer AND OLD.state = 'sent' AND NEW.state = 'voided'), false) THEN
		RAISE EXCEPTION 'a record cannot go from % to % for this company', OLD.state, NEW.state USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.state = 'closed' AND NEW.kind IN ('engineer_instruction', 'architect_instruction')
		AND NEW.cost_effect IS NULL THEN
		RAISE EXCEPTION 'an instruction closes only once its effect on cost and time is stated' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.first_viewed_at IS DISTINCT FROM OLD.first_viewed_at
		AND NOT (v_is_recipient AND OLD.first_viewed_at IS NULL) THEN
		RAISE EXCEPTION 'the first view is recorded once, by the company written to' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.acknowledged_at, NEW.acknowledged_by) IS DISTINCT FROM ROW(OLD.acknowledged_at, OLD.acknowledged_by)
		AND NOT (v_is_recipient AND OLD.state = 'sent' AND OLD.acknowledged_at IS NULL) THEN
		RAISE EXCEPTION 'receipt is confirmed once, by the company written to' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.cost_effect, NEW.time_effect) IS DISTINCT FROM ROW(OLD.cost_effect, OLD.time_effect)
		AND NOT (v_is_recipient AND OLD.cost_effect IS NULL AND NEW.state = OLD.state
			AND OLD.state IN ('acknowledged', 'replied')) THEN
		RAISE EXCEPTION 'the effect is stated once, by the company instructed' USING ERRCODE = 'check_violation';
	END IF;
	IF (NEW.closed_at IS DISTINCT FROM OLD.closed_at AND NOT (NEW.state = 'closed' AND v_is_writer))
		OR (NEW.void_reason IS DISTINCT FROM OLD.void_reason AND NOT (NEW.state = 'voided' AND v_is_writer)) THEN
		RAISE EXCEPTION 'this is recorded only by the step it belongs to' USING ERRCODE = 'check_violation';
	END IF;
	-- A reader holds the row too: nothing at all moves for a company that is neither of the two.
	IF NOT v_is_writer AND NOT v_is_recipient THEN
		RAISE EXCEPTION 'only the two companies change a record' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "correspondence_course" BEFORE INSERT OR UPDATE ON "correspondence"
FOR EACH ROW EXECUTE FUNCTION "correspondence_keeps_its_course"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "correspondence" TO "pm_app";
