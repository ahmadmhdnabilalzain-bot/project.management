-- M02-9a: requests for information (design 02 §2.6, §3.6). Three GRT tables; forward only.
-- Restore: DROP TABLE "rfi_answers", "rfi_entries", "rfis"; DROP FUNCTION "rfi_keeps_its_course"(),
-- "rfi_entry_is_of_the_writer"(), "rfi_answer_is_of_the_asked"(). Grants of record types 'rfi' and
-- 'rfi_answer' stay and name nothing.
CREATE TABLE "rfi_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rfi_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rfi_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rfi_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rfi_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"cost_impact" boolean,
	"time_impact" boolean,
	"lang" text NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "rfi_entries_kind_valid" CHECK ("rfi_entries"."kind" in ('clarification', 'reply', 'answer', 'rejection')),
	CONSTRAINT "rfi_entries_impact_of_an_answer" CHECK ("rfi_entries"."kind" = 'answer' or ("rfi_entries"."cost_impact" is null and "rfi_entries"."time_impact" is null)),
	CONSTRAINT "rfi_entries_lang_valid" CHECK ("rfi_entries"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "rfi_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rfis" (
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
	"subject" text NOT NULL,
	"question" text NOT NULL,
	"lang" text NOT NULL,
	"discipline_code" text NOT NULL,
	"place" text,
	"drawing_ref" text,
	"spec_section" text,
	"location_node_id" uuid,
	"addressed_org_id" uuid NOT NULL,
	"subcontractor_org_id" uuid,
	"state" text DEFAULT 'draft' NOT NULL,
	"answer_days" integer NOT NULL,
	"sent_at" timestamp with time zone,
	"due_on" date,
	"clarification_asked_at" timestamp with time zone,
	"paused_days" integer DEFAULT 0 NOT NULL,
	"critical_path" boolean DEFAULT false NOT NULL,
	"blocked_description" text,
	"blocked_from" date,
	"cost_impact" boolean,
	"time_impact" boolean,
	"answered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "rfis_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "rfis_row_version_positive" CHECK ("rfis"."row_version" >= 1),
	CONSTRAINT "rfis_state_valid" CHECK ("rfis"."state" in ('draft', 'open', 'clarification_requested', 'answered', 'closed', 'voided')),
	CONSTRAINT "rfis_lang_valid" CHECK ("rfis"."lang" in ('en', 'ar')),
	CONSTRAINT "rfis_discipline_code_valid" CHECK ("rfis"."discipline_code" ~ '^[A-Z0-9]{1,10}$'),
	CONSTRAINT "rfis_answer_days_valid" CHECK ("rfis"."answer_days" >= 1),
	CONSTRAINT "rfis_paused_days_valid" CHECK ("rfis"."paused_days" >= 0),
	CONSTRAINT "rfis_other_company" CHECK ("rfis"."addressed_org_id" <> "rfis"."owner_org_id"),
	CONSTRAINT "rfis_sent_complete" CHECK (("rfis"."state" = 'draft') = ("rfis"."sent_at" is null)
        and ("rfis"."sent_at" is null) = ("rfis"."ref" is null)
        and ("rfis"."sent_at" is null) = ("rfis"."due_on" is null)),
	CONSTRAINT "rfis_critical_path_complete" CHECK (not "rfis"."critical_path"
        or ("rfis"."blocked_description" is not null and "rfis"."blocked_from" is not null))
);
--> statement-breakpoint
ALTER TABLE "rfis" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rfi_answers" ADD CONSTRAINT "rfi_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_answers" ADD CONSTRAINT "rfi_answers_rfi_fk" FOREIGN KEY ("tenant_id","project_id","rfi_id") REFERENCES "public"."rfis"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_answers" ADD CONSTRAINT "rfi_answers_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_answers" ADD CONSTRAINT "rfi_answers_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_entries" ADD CONSTRAINT "rfi_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_entries" ADD CONSTRAINT "rfi_entries_rfi_fk" FOREIGN KEY ("tenant_id","project_id","rfi_id") REFERENCES "public"."rfis"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_entries" ADD CONSTRAINT "rfi_entries_org_fk" FOREIGN KEY ("tenant_id","org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfi_entries" ADD CONSTRAINT "rfi_entries_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_addressed_org_fk" FOREIGN KEY ("tenant_id","addressed_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_subcontractor_fk" FOREIGN KEY ("tenant_id","subcontractor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfis" ADD CONSTRAINT "rfis_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rfi_answers_rfi_idx" ON "rfi_answers" USING btree ("tenant_id","rfi_id");--> statement-breakpoint
CREATE INDEX "rfi_entries_rfi_idx" ON "rfi_entries" USING btree ("tenant_id","rfi_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rfis_ref_uq" ON "rfis" USING btree ("tenant_id","project_id","ref") WHERE "rfis"."ref" is not null;--> statement-breakpoint
CREATE INDEX "rfis_log_idx" ON "rfis" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "rfi_answers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("rfi_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("rfi_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "rfi_answers" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("rfi_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "rfi_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "rfi_answers"."tenant_id"
        and "record_party_grant"."project_id" = "rfi_answers"."project_id"
        and "record_party_grant"."record_type" = 'rfi_answer'
        and "record_party_grant"."record_id" = "rfi_answers"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("rfi_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "rfi_answers" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("rfi_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "rfi_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "rfi_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "rfi_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "rfi_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_answers"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_answers"."project_id"
      and "record_party_grant"."record_type" = 'rfi_answer'
      and "record_party_grant"."record_id" = "rfi_answers"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "rfi_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_answers"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_answers"."project_id"
      and "record_party_grant"."record_type" = 'rfi_answer'
      and "record_party_grant"."record_id" = "rfi_answers"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "rfi_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_answers"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_answers"."project_id"
      and "record_party_grant"."record_type" = 'rfi_answer'
      and "record_party_grant"."record_id" = "rfi_answers"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "rfi_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("rfi_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("rfi_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfi_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "rfi_entries" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("rfi_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "rfi_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "rfi_entries"."tenant_id"
        and "record_party_grant"."project_id" = "rfi_entries"."project_id"
        and "record_party_grant"."record_type" = 'rfi'
        and "record_party_grant"."record_id" = "rfi_entries"."rfi_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("rfi_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "rfi_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "rfi_entries"."tenant_id"
        and "record_party_grant"."project_id" = "rfi_entries"."project_id"
        and "record_party_grant"."record_type" = 'rfi'
        and "record_party_grant"."record_id" = "rfi_entries"."rfi_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "rfi_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "rfi_entries" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "rfi_entries" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "rfi_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_entries"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_entries"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfi_entries"."rfi_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "rfi_entries" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_entries"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_entries"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfi_entries"."rfi_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "rfi_entries" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfi_entries"."tenant_id"
      and "record_party_grant"."project_id" = "rfi_entries"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfi_entries"."rfi_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "rfis" AS PERMISSIVE FOR ALL TO "pm_app" USING ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "rfis" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "rfis"."tenant_id"
        and "record_party_grant"."project_id" = "rfis"."project_id"
        and "record_party_grant"."record_type" = 'rfi'
        and "record_party_grant"."record_id" = "rfis"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "rfis" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "rfis" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "rfis" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "rfis" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "rfis" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfis"."tenant_id"
      and "record_party_grant"."project_id" = "rfis"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfis"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "rfis" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfis"."tenant_id"
      and "record_party_grant"."project_id" = "rfis"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfis"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "rfis" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "rfis"."tenant_id"
      and "record_party_grant"."project_id" = "rfis"."project_id"
      and "record_party_grant"."record_type" = 'rfi'
      and "record_party_grant"."record_id" = "rfis"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
ALTER TABLE "rfis" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('rfis'::regclass, 'rfi');--> statement-breakpoint
ALTER TABLE "rfi_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('rfi_entries'::regclass, 'rfi', 'rfi_id');--> statement-breakpoint
CREATE TRIGGER "rfis_bump_row_version" BEFORE UPDATE ON "rfis"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
-- Both companies hold the record and may write its row, so the database says who may move it on:
-- the company asked answers and asks back; the company that asks sends, replies, sends an answer
-- back, closes and withdraws. What a move records changes with that move alone, what was sent never
-- changes, and closed or withdrawn is the end.
CREATE FUNCTION "rfi_keeps_its_course"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_move text := 'none';
	v_asked_gone boolean := false;
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.state <> 'draft' OR NEW.owner_org_id IS DISTINCT FROM v_party THEN
			RAISE EXCEPTION 'a request begins as a draft of the company that asks' USING ERRCODE = 'check_violation';
		END IF;
		IF NEW.clarification_asked_at IS NOT NULL OR NEW.paused_days <> 0 OR NEW.cost_impact IS NOT NULL
			OR NEW.time_impact IS NOT NULL OR NEW.answered_at IS NOT NULL OR NEW.closed_at IS NOT NULL
			OR NEW.void_reason IS NOT NULL THEN
			RAISE EXCEPTION 'a draft has nothing of what happens after it is sent' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	IF OLD.state IN ('closed', 'voided') THEN
		RAISE EXCEPTION 'a closed or withdrawn request cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.owner_org_id, NEW.created_by, NEW.created_at)
		IS DISTINCT FROM ROW(OLD.owner_org_id, OLD.created_by, OLD.created_at) THEN
		RAISE EXCEPTION 'who made a request, and when, cannot change' USING ERRCODE = 'check_violation';
	END IF;
	-- Removing a company from the project takes its grants: then nobody holds what was asked of it,
	-- also when the company is back, or back as a reader.
	IF OLD.state IN ('open', 'clarification_requested') THEN
		v_asked_gone := NOT EXISTS (SELECT 1 FROM public.record_party_grant g
			WHERE g.record_type = 'rfi' AND g.record_id = OLD.id AND g.org_id = OLD.addressed_org_id
				AND g.grant_role = 'addressee');
	END IF;
	-- It may go to the same company again, so sending it anew is a redirect whoever is named.
	IF OLD.state <> 'draft' AND (NEW.addressed_org_id IS DISTINCT FROM OLD.addressed_org_id
		OR (v_asked_gone AND NEW.state = 'open'
			AND ROW(NEW.state, NEW.due_on, NEW.clarification_asked_at, NEW.paused_days)
				IS DISTINCT FROM ROW(OLD.state, OLD.due_on, OLD.clarification_asked_at, OLD.paused_days))) THEN
		IF NOT (v_asked_gone AND v_party = OLD.owner_org_id AND NEW.state = 'open') THEN
			RAISE EXCEPTION 'a request goes to another company only when the one asked has left' USING ERRCODE = 'check_violation';
		END IF;
		v_move := 'redirect';
	END IF;
	IF OLD.state = 'draft' THEN
		IF v_party IS DISTINCT FROM OLD.owner_org_id OR NEW.state NOT IN ('draft', 'open') THEN
			RAISE EXCEPTION 'only its owner changes or sends a draft' USING ERRCODE = 'check_violation';
		END IF;
	ELSIF ROW(NEW.ref, NEW.subject, NEW.question, NEW.lang, NEW.discipline_code, NEW.location_node_id,
			NEW.subcontractor_org_id, NEW.place, NEW.drawing_ref, NEW.spec_section,
			NEW.answer_days, NEW.sent_at,
			NEW.critical_path, NEW.blocked_description, NEW.blocked_from)
		IS DISTINCT FROM ROW(OLD.ref, OLD.subject, OLD.question, OLD.lang, OLD.discipline_code,
			OLD.location_node_id, OLD.subcontractor_org_id, OLD.place,
			OLD.drawing_ref, OLD.spec_section, OLD.answer_days,
			OLD.sent_at, OLD.critical_path, OLD.blocked_description, OLD.blocked_from) THEN
		RAISE EXCEPTION 'what was sent cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF v_move <> 'redirect' AND NEW.state IS DISTINCT FROM OLD.state THEN
		v_move := CASE
			WHEN OLD.state = 'draft' THEN 'send'
			WHEN OLD.state = 'open' AND NEW.state = 'clarification_requested'
				AND v_party = OLD.addressed_org_id THEN 'ask'
			WHEN OLD.state = 'open' AND NEW.state = 'answered'
				AND v_party = OLD.addressed_org_id THEN 'answer'
			WHEN OLD.state = 'clarification_requested' AND NEW.state = 'open'
				AND v_party = OLD.owner_org_id AND NOT v_asked_gone THEN 'reply'
			WHEN OLD.state = 'answered' AND NEW.state = 'open'
				AND v_party = OLD.owner_org_id THEN 'reopen'
			WHEN OLD.state = 'answered' AND NEW.state = 'closed'
				AND v_party = OLD.owner_org_id THEN 'close'
			WHEN OLD.state IN ('open', 'clarification_requested') AND NEW.state = 'voided'
				AND v_party = OLD.owner_org_id THEN 'void'
		END;
		IF v_move IS NULL THEN
			RAISE EXCEPTION 'a request cannot go from % to % for this company', OLD.state, NEW.state USING ERRCODE = 'check_violation';
		END IF;
	END IF;
	-- A new round starts clean.
	IF v_move = 'reopen' AND (NEW.clarification_asked_at IS NOT NULL OR NEW.paused_days <> 0
		OR NEW.cost_impact IS NOT NULL OR NEW.time_impact IS NOT NULL OR NEW.answered_at IS NOT NULL) THEN
		RAISE EXCEPTION 'a new round carries nothing of the answer before' USING ERRCODE = 'check_violation';
	END IF;
	IF v_move = 'redirect' AND (NEW.clarification_asked_at IS NOT NULL OR NEW.paused_days <> 0) THEN
		RAISE EXCEPTION 'a new company gets the whole time to answer' USING ERRCODE = 'check_violation';
	END IF;
	IF (v_move NOT IN ('send', 'reply', 'reopen', 'redirect') AND NEW.due_on IS DISTINCT FROM OLD.due_on)
		OR (v_move NOT IN ('reply', 'reopen', 'redirect') AND NEW.paused_days IS DISTINCT FROM OLD.paused_days)
		OR (v_move NOT IN ('ask', 'reopen', 'redirect')
			AND NEW.clarification_asked_at IS DISTINCT FROM OLD.clarification_asked_at)
		OR (v_move NOT IN ('answer', 'reopen') AND ROW(NEW.cost_impact, NEW.time_impact, NEW.answered_at)
			IS DISTINCT FROM ROW(OLD.cost_impact, OLD.time_impact, OLD.answered_at))
		OR (v_move <> 'close' AND NEW.closed_at IS DISTINCT FROM OLD.closed_at)
		OR (v_move <> 'void' AND NEW.void_reason IS DISTINCT FROM OLD.void_reason) THEN
		RAISE EXCEPTION 'this is recorded only by the step it belongs to' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "rfis_course" BEFORE INSERT OR UPDATE ON "rfis"
FOR EACH ROW EXECUTE FUNCTION "rfi_keeps_its_course"();--> statement-breakpoint
-- An entry is written by the company whose turn it is: the company asked while the request is open,
-- the company that asks while a clarification or its view of an answer is awaited. The row is held while it is checked.
CREATE FUNCTION "rfi_entry_is_of_the_writer"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_rfi record;
BEGIN
	IF NEW.org_id IS DISTINCT FROM v_party THEN
		RAISE EXCEPTION 'an entry is written in the name of its own company' USING ERRCODE = 'check_violation';
	END IF;
	SELECT state, owner_org_id, addressed_org_id INTO v_rfi
		FROM public.rfis WHERE id = NEW.rfi_id FOR SHARE;
	IF NOT coalesce(CASE
		WHEN NEW.kind IN ('answer', 'clarification')
			THEN v_rfi.state = 'open' AND v_party = v_rfi.addressed_org_id
		WHEN NEW.kind = 'reply'
			THEN v_rfi.state = 'clarification_requested' AND v_party = v_rfi.owner_org_id
				AND EXISTS (SELECT 1 FROM public.record_party_grant g WHERE g.record_type = 'rfi'
					AND g.record_id = NEW.rfi_id AND g.org_id = v_rfi.addressed_org_id
					AND g.grant_role = 'addressee')
		WHEN NEW.kind = 'rejection'
			THEN v_rfi.state = 'answered' AND v_party = v_rfi.owner_org_id
	END, false) THEN
		RAISE EXCEPTION 'this company cannot write that on the request now' USING ERRCODE = 'check_violation';
	END IF;
	NEW.created_at := now();
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "rfi_entries_writer" BEFORE INSERT ON "rfi_entries"
FOR EACH ROW EXECUTE FUNCTION "rfi_entry_is_of_the_writer"();--> statement-breakpoint
ALTER TABLE "rfi_answers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('rfi_answers'::regclass, 'rfi_answer');--> statement-breakpoint
-- The place for an answer's files is opened by the company asked, while an answer is awaited.
CREATE FUNCTION "rfi_answer_is_of_the_asked"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_rfi record;
BEGIN
	SELECT state, addressed_org_id INTO v_rfi FROM public.rfis WHERE id = NEW.rfi_id FOR SHARE;
	IF NOT coalesce(v_rfi.state IN ('open', 'clarification_requested')
		AND v_party = v_rfi.addressed_org_id AND NEW.owner_org_id = v_party, false) THEN
		RAISE EXCEPTION 'only the company asked prepares an answer, while one is awaited' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "rfi_answers_asked" BEFORE INSERT ON "rfi_answers"
FOR EACH ROW EXECUTE FUNCTION "rfi_answer_is_of_the_asked"();--> statement-breakpoint
GRANT SELECT, INSERT ON "rfi_answers" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "rfis" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "rfi_entries" TO "pm_app";
