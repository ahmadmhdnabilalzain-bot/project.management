-- M07-8a (ITP-1): inspection and test plans and their points (design 04-itp §2). The tables are
-- generated from platform/database/schema/itps.ts; then FORCE, the guards and the grants.
-- Restore: before any plan is approved, drop the two tables and the functions itp_guard,
-- itp_starts_as_draft and itp_point_needs_draft; after one, restore the pre-migration backup.
CREATE TABLE "itp" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"title" text NOT NULL,
	"discipline_code" text NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"spec_clause" text,
	"lang" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"reviewer_org_id" uuid,
	"workflow_instance_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"return_reason" text,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "itp_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "itp_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "itp_status_valid" CHECK ("itp"."status" in ('draft', 'submitted', 'approved', 'active', 'closed')),
	CONSTRAINT "itp_lang_valid" CHECK ("itp"."lang" in ('en', 'ar')),
	CONSTRAINT "itp_discipline_code_valid" CHECK ("itp"."discipline_code" ~ '^[A-Z0-9_-]{1,32}$'),
	CONSTRAINT "itp_title_present" CHECK (length(btrim("itp"."title")) > 0),
	CONSTRAINT "itp_sent_complete" CHECK ("itp"."status" = 'draft' or ("itp"."submitted_at" is not null and "itp"."reviewer_org_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "itp" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "itp_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"itp_id" uuid NOT NULL,
	"step_no" smallint NOT NULL,
	"point_type" text NOT NULL,
	"title" text NOT NULL,
	"criteria" text,
	"notice_hours" smallint NOT NULL,
	"checklist" jsonb NOT NULL,
	CONSTRAINT "itp_points_step_uq" UNIQUE("tenant_id","itp_id","step_no"),
	CONSTRAINT "itp_points_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "itp_points_type_valid" CHECK ("itp_points"."point_type" in ('hold', 'witness', 'surveillance')),
	CONSTRAINT "itp_points_step_positive" CHECK ("itp_points"."step_no" > 0),
	CONSTRAINT "itp_points_notice_not_negative" CHECK ("itp_points"."notice_hours" >= 0)
);
--> statement-breakpoint
ALTER TABLE "itp_points" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_reviewer_fk" FOREIGN KEY ("tenant_id","reviewer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp" ADD CONSTRAINT "itp_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp_points" ADD CONSTRAINT "itp_points_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itp_points" ADD CONSTRAINT "itp_points_itp_fk" FOREIGN KEY ("tenant_id","project_id","itp_id") REFERENCES "public"."itp"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "itp_list_idx" ON "itp" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "itp_node_idx" ON "itp" USING btree ("tenant_id","project_id","wbs_node_id","status");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "itp" AS PERMISSIVE FOR ALL TO "pm_app" USING ("itp"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "itp"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("itp"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "itp"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "itp_points" AS PERMISSIVE FOR ALL TO "pm_app" USING ("itp_points"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "itp_points"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("itp_points"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "itp_points"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "itp" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "itp_points" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A plan moves one way (design 04-itp §3), its content is written only while it is a draft, and it
-- is not sent with a point nobody can judge (R-4).
CREATE FUNCTION "itp_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF OLD.status = 'closed' THEN
		RAISE EXCEPTION 'a closed plan cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN
		(('draft', 'submitted'), ('submitted', 'draft'), ('submitted', 'approved'),
		 ('approved', 'active'), ('active', 'closed')) THEN
		RAISE EXCEPTION 'a plan does not go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status <> 'draft' AND (NEW.title, NEW.discipline_code, NEW.wbs_node_id, NEW.spec_clause, NEW.lang)
		IS DISTINCT FROM (OLD.title, OLD.discipline_code, OLD.wbs_node_id, OLD.spec_clause, OLD.lang) THEN
		RAISE EXCEPTION 'a plan that was sent cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status = 'draft' AND NEW.status = 'submitted' AND (
		NOT EXISTS (SELECT 1 FROM public.itp_points p WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id)
		OR EXISTS (SELECT 1 FROM public.itp_points p
			WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id AND length(btrim(coalesce(p.criteria, ''))) = 0)
	) THEN
		RAISE EXCEPTION 'a plan is sent with points, each with criteria' USING ERRCODE = 'check_violation';
	END IF;
	-- Until releases exist (ITP-2), a hold point is never released.
	IF NEW.status = 'closed' AND EXISTS (SELECT 1 FROM public.itp_points p
		WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id AND p.point_type = 'hold') THEN
		RAISE EXCEPTION 'a plan with an unreleased hold point stays open' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "itp_starts_as_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF NEW.status <> 'draft' THEN
		RAISE EXCEPTION 'a plan starts as a draft' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "itp_starts_as_draft" BEFORE INSERT ON "itp" FOR EACH ROW EXECUTE FUNCTION "itp_starts_as_draft"();
--> statement-breakpoint
CREATE TRIGGER "itp_guard" BEFORE UPDATE ON "itp" FOR EACH ROW EXECUTE FUNCTION "itp_guard"();
--> statement-breakpoint
CREATE TRIGGER "itp_bump_row_version" BEFORE UPDATE ON "itp"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- The lock on the plan keeps a point from slipping in while the plan is being sent.
CREATE FUNCTION "itp_point_needs_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
	point public.itp_points := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
	PERFORM 1 FROM public.itp i
		WHERE i.tenant_id = point.tenant_id AND i.id = point.itp_id AND i.status = 'draft'
		FOR SHARE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'points are written only while the plan is a draft' USING ERRCODE = 'check_violation';
	END IF;
	RETURN point;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "itp_points_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "itp_points"
	FOR EACH ROW EXECUTE FUNCTION "itp_point_needs_draft"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "itp" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "title", "discipline_code", "wbs_node_id", "spec_clause", "lang", "reviewer_org_id", "workflow_instance_id", "submitted_at", "approved_at", "activated_at", "closed_at", "return_reason", "updated_by", "updated_at", "row_version") ON "itp" TO "pm_app";
--> statement-breakpoint
-- A draft is rewritten whole.
GRANT SELECT, INSERT, DELETE ON "itp_points" TO "pm_app";
