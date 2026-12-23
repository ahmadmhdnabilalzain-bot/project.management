-- P-NOTES: notes and marks on a drawing outside a review (docs/design/markup-and-stamps.md §2b).
-- A private layer is PRV; sharing copies it into a GRT child of the drawing revision, which only
-- gains rows. Generated from drawing-notes.schema.ts, then the triggers. Forward only; before any
-- layer is shared it is undone by dropping the two tables, the two functions and the constraint
-- `drawing_revisions_tenant_project_id_uq`.
-- The foreign keys of the two tables need this first.
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id");--> statement-breakpoint
CREATE TABLE "drawing_note_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"drawing_revision_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"document" jsonb NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_note_drafts_row_version_positive" CHECK ("drawing_note_drafts"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "drawing_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"drawing_revision_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"document" jsonb NOT NULL,
	"author_org_id" uuid NOT NULL,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drawing_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ADD CONSTRAINT "drawing_note_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ADD CONSTRAINT "drawing_note_drafts_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ADD CONSTRAINT "drawing_note_drafts_revision_fk" FOREIGN KEY ("tenant_id","project_id","drawing_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ADD CONSTRAINT "drawing_note_drafts_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" ADD CONSTRAINT "drawing_note_drafts_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_revision_fk" FOREIGN KEY ("tenant_id","project_id","drawing_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_author_org_fk" FOREIGN KEY ("tenant_id","author_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_note_drafts_layer_uq" ON "drawing_note_drafts" USING btree ("tenant_id","drawing_revision_id","author_user_id");--> statement-breakpoint
CREATE INDEX "drawing_notes_revision_idx" ON "drawing_notes" USING btree ("tenant_id","drawing_revision_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_note_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_note_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_note_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_note_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_note_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "drawing_note_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_note_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("drawing_note_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_note_drafts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_note_drafts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_note_drafts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_notes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "drawing_notes" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_notes"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_notes"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_notes"."drawing_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("drawing_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_notes"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_notes"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_notes"."drawing_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_notes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_notes" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_notes" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "shared_own_org" ON "drawing_notes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("drawing_notes"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "drawing_note_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_notes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('drawing_notes'::regclass, 'drawing_revision', 'drawing_revision_id');
--> statement-breakpoint
-- Marks are written on the published revision and on its own file, by a company that holds it (the
-- row is read in the writer's scope). The share lock makes a save and a supersede queue: whichever
-- is second sees what the first did.
CREATE FUNCTION "drawing_note_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM 1 FROM public.drawing_revisions r
	WHERE r.tenant_id = NEW.tenant_id AND r.project_id = NEW.project_id
		AND r.id = NEW.drawing_revision_id AND r.container = 'published'
		AND r.attachment_id = NEW.attachment_id AND r.file_sha256 = NEW.file_sha256
	FOR SHARE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'notes are written on the file of a published revision' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_TABLE_NAME = 'drawing_notes' THEN
		NEW.shared_at := transaction_timestamp();
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "drawing_note_is_never_changed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'a shared note cannot be changed or removed' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "drawing_note_drafts_revision" BEFORE INSERT OR UPDATE ON "drawing_note_drafts"
	FOR EACH ROW EXECUTE FUNCTION "drawing_note_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "drawing_note_drafts_bump_row_version" BEFORE UPDATE ON "drawing_note_drafts"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "drawing_notes_revision" BEFORE INSERT ON "drawing_notes"
	FOR EACH ROW EXECUTE FUNCTION "drawing_note_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "drawing_notes_shared" BEFORE UPDATE OR DELETE ON "drawing_notes"
	FOR EACH ROW EXECUTE FUNCTION "drawing_note_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "drawing_notes_no_truncate" BEFORE TRUNCATE ON "drawing_notes"
	FOR EACH STATEMENT EXECUTE FUNCTION "drawing_note_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "drawing_note_drafts" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "drawing_notes" TO "pm_app";
