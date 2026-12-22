-- Document control, slice M02-2a: the drawing register (design 02 §2.3). DDL generated from
-- drawings.schema.ts, then the grant declaration and the two guards. Forward only; before any row
-- exists it is undone by dropping both tables and the two functions.
CREATE TABLE "drawing_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"code" text NOT NULL,
	"container" text DEFAULT 'wip' NOT NULL,
	"status_code" text,
	"reason_for_issue" text NOT NULL,
	"attachment_id" uuid,
	"file_sha256" text,
	"archive_reason" text,
	"superseded_by_revision_id" uuid,
	"supersedes_revision_id" uuid,
	"issued_by" uuid,
	"issued_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "drawing_revisions_seq_uq" UNIQUE("tenant_id","drawing_id","seq"),
	CONSTRAINT "drawing_revisions_code_uq" UNIQUE("tenant_id","drawing_id","code"),
	CONSTRAINT "drawing_revisions_drawing_id_uq" UNIQUE("tenant_id","project_id","drawing_id","id"),
	CONSTRAINT "drawing_revisions_container_valid" CHECK ("drawing_revisions"."container" in ('wip', 'shared', 'published', 'archived')),
	CONSTRAINT "drawing_revisions_seq_positive" CHECK ("drawing_revisions"."seq" > 0),
	CONSTRAINT "drawing_revisions_reason_present" CHECK (btrim("drawing_revisions"."reason_for_issue") <> ''),
	CONSTRAINT "drawing_revisions_archive_reason_set" CHECK (("drawing_revisions"."container" = 'archived') = ("drawing_revisions"."archive_reason" is not null))
);

--> statement-breakpoint
ALTER TABLE "drawing_revisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "drawings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"title_en" text,
	"title_ar" text,
	"discipline_code" text NOT NULL,
	"drawing_type" text NOT NULL,
	"phase" text,
	"location_node_id" uuid,
	"current_published_revision_id" uuid,
	"revision_phase" text DEFAULT 'preliminary' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "drawings_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "drawings_originator_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "drawings_title_present" CHECK (coalesce(btrim("drawings"."title_en"), btrim("drawings"."title_ar"), '') <> ''),
	CONSTRAINT "drawings_type_valid" CHECK ("drawings"."drawing_type" in ('concept', 'schematic', 'detailed_design', 'ifc', 'shop_drawing', 'as_built')),
	CONSTRAINT "drawings_status_valid" CHECK ("drawings"."status" in ('active', 'void')),
	CONSTRAINT "drawings_revision_phase_valid" CHECK ("drawings"."revision_phase" in ('preliminary', 'contract'))
);

--> statement-breakpoint
ALTER TABLE "drawings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_drawing_fk" FOREIGN KEY ("tenant_id","project_id","drawing_id","owner_org_id") REFERENCES "public"."drawings"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_current_revision_fk" FOREIGN KEY ("tenant_id","project_id","id","current_published_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","drawing_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_revisions_one_published_uq" ON "drawing_revisions" USING btree ("tenant_id","drawing_id") WHERE "drawing_revisions"."container" = 'published';
--> statement-breakpoint
CREATE INDEX "drawing_revisions_container_idx" ON "drawing_revisions" USING btree ("tenant_id","project_id","container");
--> statement-breakpoint
CREATE UNIQUE INDEX "drawings_ref_uq" ON "drawings" USING btree ("tenant_id","project_id","ref");
--> statement-breakpoint
CREATE INDEX "drawings_discipline_idx" ON "drawings" USING btree ("tenant_id","project_id","discipline_code");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_revisions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "drawing_revisions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_revisions"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_revisions"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_revisions"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "drawing_revisions" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawings" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawings" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawings" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "drawings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_revisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('drawing_revisions'::regclass, 'drawing_revision');
--> statement-breakpoint
-- Nothing is deleted: a drawing is voided and a revision archived.
GRANT SELECT, INSERT, UPDATE ON "drawings", "drawing_revisions" TO "pm_app";
--> statement-breakpoint
-- The number of a drawing is what NumberingService issued on the project, written once, and the
-- company that registered it stays its originator.
CREATE FUNCTION "public"."drawings_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF NEW.ref IS DISTINCT FROM OLD.ref THEN
			RAISE EXCEPTION 'the number of a drawing never changes' USING ERRCODE = 'DC002';
		END IF;
		IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id THEN
			RAISE EXCEPTION 'the originator of a drawing never changes' USING ERRCODE = 'DC006';
		END IF;
	ELSIF NOT EXISTS (
		SELECT 1 FROM public.record_number_issue i
		WHERE i.tenant_id = NEW.tenant_id AND i.project_id = NEW.project_id
			AND i.series = 'DWG' AND i.number = NEW.ref
	) THEN
		RAISE EXCEPTION 'the number of a drawing must be issued by NumberingService' USING ERRCODE = 'DC001';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."drawings_guard"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "drawings_guard" BEFORE INSERT OR UPDATE ON "public"."drawings"
	FOR EACH ROW EXECUTE FUNCTION "public"."drawings_guard"();
--> statement-breakpoint
-- R-18: what was shared or published stays as it was. A revision starts in work in progress and only
-- makes the moves of design 02 §3.2; identity never changes, the content is frozen outside work in
-- progress, a published revision only gets what archiving it sets, and an archived one is final.
CREATE FUNCTION "public"."drawing_revisions_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_settable text[] := ARRAY['updated_at', 'updated_by', 'version'];
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'a drawing revision is never deleted' USING ERRCODE = 'DC004';
	END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.container <> 'wip' THEN
			RAISE EXCEPTION 'a drawing revision starts in work in progress' USING ERRCODE = 'DC005';
		END IF;
		RETURN NEW;
	END IF;
	IF OLD.container = 'archived' OR (NEW.container <> OLD.container AND (OLD.container, NEW.container)
			NOT IN (('wip', 'shared'), ('shared', 'wip'), ('shared', 'published'), ('published', 'archived'))) THEN
		RAISE EXCEPTION 'a % revision cannot move or change that way', OLD.container USING ERRCODE = 'DC005';
	END IF;
	IF OLD.container = 'published' AND NEW.container = 'archived' THEN
		v_settable := v_settable || ARRAY['container', 'archive_reason', 'superseded_by_revision_id', 'archived_at'];
	END IF;
	IF ROW(NEW.id, NEW.tenant_id, NEW.project_id, NEW.drawing_id, NEW.owner_org_id, NEW.seq, NEW.code)
			IS DISTINCT FROM
			ROW(OLD.id, OLD.tenant_id, OLD.project_id, OLD.drawing_id, OLD.owner_org_id, OLD.seq, OLD.code)
		OR (OLD.container <> 'wip' AND ROW(NEW.reason_for_issue, NEW.attachment_id, NEW.file_sha256)
			IS DISTINCT FROM ROW(OLD.reason_for_issue, OLD.attachment_id, OLD.file_sha256))
		OR (OLD.container = 'published' AND to_jsonb(NEW) - v_settable IS DISTINCT FROM to_jsonb(OLD) - v_settable) THEN
		RAISE EXCEPTION 'the content of an issued drawing revision never changes' USING ERRCODE = 'DC003';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."drawing_revisions_guard"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "drawing_revisions_guard" BEFORE INSERT OR UPDATE OR DELETE ON "public"."drawing_revisions"
	FOR EACH ROW EXECUTE FUNCTION "public"."drawing_revisions_guard"();
