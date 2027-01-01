-- M07-2a: work inspection requests (design 04-quality §2.4). Generated from schema/inspections.ts,
-- then the grants and triggers. Restore: before any result is recorded, drop the five tables and
-- the functions below; after one is recorded, restore the pre-migration backup.
CREATE TABLE "inspection_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"notes" text,
	"lang" text NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"result" text,
	"result_comment" text,
	"inspected_by" uuid,
	"inspected_at" timestamp with time zone,
	"returned_reason" text,
	"sent_no_itp_reason" text,
	"returned_at" timestamp with time zone,
	CONSTRAINT "inspection_attempts_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "inspection_attempts_no_uq" UNIQUE("tenant_id","project_id","request_id","attempt_no"),
	CONSTRAINT "inspection_attempts_lang_valid" CHECK ("inspection_attempts"."lang" in ('en', 'ar')),
	CONSTRAINT "inspection_attempts_result_valid" CHECK ("inspection_attempts"."result" in ('approved', 'approved_with_comments', 'rejected')),
	CONSTRAINT "inspection_attempts_not_own_work" CHECK ("inspection_attempts"."inspected_by" is null or "inspection_attempts"."inspected_by" <> "inspection_attempts"."submitted_by")
);
--> statement-breakpoint
ALTER TABLE "inspection_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection_checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"position" integer NOT NULL,
	"text_en" text NOT NULL,
	"text_ar" text NOT NULL,
	"mandatory" boolean NOT NULL,
	"requester_answer" text DEFAULT 'unanswered' NOT NULL,
	"requester_na_reason" text,
	"inspector_answer" text DEFAULT 'unanswered' NOT NULL,
	"inspector_na_reason" text,
	"inspector_comment" text,
	CONSTRAINT "inspection_checklist_items_key_uq" UNIQUE("tenant_id","attempt_id","item_key"),
	CONSTRAINT "inspection_checklist_items_requester_valid" CHECK ("inspection_checklist_items"."requester_answer" in ('yes', 'no', 'na', 'unanswered')),
	CONSTRAINT "inspection_checklist_items_inspector_valid" CHECK ("inspection_checklist_items"."inspector_answer" in ('yes', 'no', 'na', 'unanswered')),
	CONSTRAINT "inspection_checklist_items_requester_reason" CHECK ("inspection_checklist_items"."requester_answer" <> 'na' or length(btrim(coalesce("inspection_checklist_items"."requester_na_reason", ''))) > 0),
	CONSTRAINT "inspection_checklist_items_inspector_reason" CHECK ("inspection_checklist_items"."inspector_answer" <> 'na' or length(btrim(coalesce("inspection_checklist_items"."inspector_na_reason", ''))) > 0)
);
--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"counterpart_org_id" uuid,
	"discipline_code" text NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"location_node_id" uuid NOT NULL,
	"no_itp_reason" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_attempt_no" integer DEFAULT 1 NOT NULL,
	"workflow_instance_id" uuid,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "inspection_requests_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "inspection_requests_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "inspection_requests_status_valid" CHECK ("inspection_requests"."status" in ('draft', 'submitted', 'scheduled', 'returned', 'approved', 'approved_with_comments', 'rejected', 'cancelled')),
	CONSTRAINT "inspection_requests_reason_present" CHECK (length(btrim("inspection_requests"."no_itp_reason")) > 0),
	CONSTRAINT "inspection_requests_attempt_positive" CHECK ("inspection_requests"."current_attempt_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "inspection_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inspection_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"actor_id" uuid NOT NULL,
	"actor_org_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "inspection_slots_seq_uq" UNIQUE("tenant_id","attempt_id","seq"),
	CONSTRAINT "inspection_slots_kind_valid" CHECK ("inspection_slots"."kind" in ('requested', 'proposed', 'accepted', 'confirmed')),
	CONSTRAINT "inspection_slots_order" CHECK ("inspection_slots"."ends_at" > "inspection_slots"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "inspection_slots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "wir_comment_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"text" text NOT NULL,
	"lang" text NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"issued_at" timestamp with time zone,
	"done_by" uuid,
	"done_at" timestamp with time zone,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "wir_comment_actions_status_valid" CHECK ("wir_comment_actions"."status" in ('open', 'done', 'accepted')),
	CONSTRAINT "wir_comment_actions_lang_valid" CHECK ("wir_comment_actions"."lang" in ('en', 'ar')),
	CONSTRAINT "wir_comment_actions_not_own_work" CHECK ("wir_comment_actions"."accepted_by" is null or "wir_comment_actions"."accepted_by" <> "wir_comment_actions"."done_by")
);
--> statement-breakpoint
ALTER TABLE "wir_comment_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_attempts" ADD CONSTRAINT "inspection_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_attempts" ADD CONSTRAINT "inspection_attempts_request_fk" FOREIGN KEY ("tenant_id","project_id","request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_attempts" ADD CONSTRAINT "inspection_attempts_submitter_fk" FOREIGN KEY ("tenant_id","submitted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_attempts" ADD CONSTRAINT "inspection_attempts_inspector_fk" FOREIGN KEY ("tenant_id","inspected_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" ADD CONSTRAINT "inspection_checklist_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" ADD CONSTRAINT "inspection_checklist_items_attempt_fk" FOREIGN KEY ("tenant_id","project_id","attempt_id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_counterpart_fk" FOREIGN KEY ("tenant_id","counterpart_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_slots" ADD CONSTRAINT "inspection_slots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_slots" ADD CONSTRAINT "inspection_slots_attempt_fk" FOREIGN KEY ("tenant_id","project_id","attempt_id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_slots" ADD CONSTRAINT "inspection_slots_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_slots" ADD CONSTRAINT "inspection_slots_org_fk" FOREIGN KEY ("tenant_id","actor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wir_comment_actions" ADD CONSTRAINT "wir_comment_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wir_comment_actions" ADD CONSTRAINT "wir_comment_actions_attempt_fk" FOREIGN KEY ("tenant_id","project_id","attempt_id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wir_comment_actions" ADD CONSTRAINT "wir_comment_actions_done_fk" FOREIGN KEY ("tenant_id","done_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wir_comment_actions" ADD CONSTRAINT "wir_comment_actions_accepted_fk" FOREIGN KEY ("tenant_id","accepted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_requests_list_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "inspection_requests_queue_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","counterpart_org_id","status");--> statement-breakpoint
CREATE INDEX "inspection_requests_owner_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","owner_org_id","status");--> statement-breakpoint
CREATE INDEX "inspection_requests_location_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","location_node_id");--> statement-breakpoint
CREATE INDEX "inspection_requests_wbs_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","wbs_node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_slots_agreed_uq" ON "inspection_slots" USING btree ("tenant_id","attempt_id") WHERE "inspection_slots"."kind" in ('accepted', 'confirmed');--> statement-breakpoint
CREATE INDEX "wir_comment_actions_attempt_idx" ON "wir_comment_actions" USING btree ("tenant_id","attempt_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_attempts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_attempts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_attempts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_checklist_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_checklist_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_checklist_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_checklist_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_checklist_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_requests" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_requests"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_requests"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_requests"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_requests"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_slots" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_slots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_slots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_slots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_slots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "wir_comment_actions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("wir_comment_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wir_comment_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("wir_comment_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wir_comment_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "inspection_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_attempts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_slots" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_checklist_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wir_comment_actions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- R-8, R-54: nobody inspects what they created. The CHECK covers the sender; the creator is on
-- another table.
CREATE FUNCTION "inspection_is_not_own_work"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.inspected_by IS NOT NULL AND EXISTS (
		SELECT 1 FROM public.inspection_requests r
		WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id AND r.created_by = NEW.inspected_by
	) THEN
		RAISE EXCEPTION 'the creator of a request does not inspect it' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "inspection_attempts_not_own_work_creator" BEFORE INSERT OR UPDATE ON "inspection_attempts"
	FOR EACH ROW EXECUTE FUNCTION "inspection_is_not_own_work"();
--> statement-breakpoint
-- A result or a return, once recorded, is not rewritten.
CREATE FUNCTION "inspection_result_is_final"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.result IS NOT NULL OR OLD.returned_at IS NOT NULL THEN
		RAISE EXCEPTION 'a recorded inspection result cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "inspection_attempts_result_final" BEFORE UPDATE ON "inspection_attempts"
	FOR EACH ROW EXECUTE FUNCTION "inspection_result_is_final"();
--> statement-breakpoint
CREATE TRIGGER "inspection_requests_bump_row_version" BEFORE UPDATE ON "inspection_requests"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "wir_comment_actions_bump_row_version" BEFORE UPDATE ON "wir_comment_actions"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "inspection_requests" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("counterpart_org_id", "wbs_node_id", "location_node_id", "no_itp_reason", "status", "current_attempt_no", "workflow_instance_id", "updated_by", "updated_at", "row_version") ON "inspection_requests" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "inspection_attempts" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("notes", "lang", "submitted_by", "submitted_at", "result", "result_comment", "inspected_by", "inspected_at", "returned_reason", "returned_at", "sent_no_itp_reason") ON "inspection_attempts" TO "pm_app";
--> statement-breakpoint
-- The booking history is append only.
GRANT SELECT, INSERT ON "inspection_slots" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "inspection_checklist_items" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("requester_answer", "requester_na_reason", "inspector_answer", "inspector_na_reason", "inspector_comment") ON "inspection_checklist_items" TO "pm_app";
--> statement-breakpoint
-- A drafted action is replaced as a whole; an issued one is never removed.
GRANT SELECT, INSERT, DELETE ON "wir_comment_actions" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "issued_at", "done_by", "done_at", "accepted_by", "accepted_at", "row_version") ON "wir_comment_actions" TO "pm_app";
--> statement-breakpoint
CREATE FUNCTION "wir_issued_action_stays"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.issued_at IS NOT NULL THEN
		RAISE EXCEPTION 'an issued action is never removed' USING ERRCODE = 'check_violation';
	END IF;
	RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "wir_comment_actions_issued_stays" BEFORE DELETE ON "wir_comment_actions"
	FOR EACH ROW EXECUTE FUNCTION "wir_issued_action_stays"();
