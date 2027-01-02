-- Links from an element of a 3D model to a record (docs/design/model-viewer.md, V3).
-- Rollback: DROP TABLE model_element_links; nothing else refers to it.
CREATE TABLE "model_element_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"revision_seq" integer NOT NULL,
	"element_id" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "model_element_links_element_format" CHECK ("model_element_links"."element_id" ~ '^[0-9A-Za-z_$]{22}$'),
	CONSTRAINT "model_element_links_subject_type_format" CHECK ("model_element_links"."subject_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "model_element_links_removed_pair" CHECK (("model_element_links"."removed_at" is null) = ("model_element_links"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "model_element_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "model_element_links" ADD CONSTRAINT "model_element_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_element_links" ADD CONSTRAINT "model_element_links_drawing_fk" FOREIGN KEY ("tenant_id","project_id","drawing_id") REFERENCES "public"."drawings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_element_links" ADD CONSTRAINT "model_element_links_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_element_links" ADD CONSTRAINT "model_element_links_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "model_element_links_live_uq" ON "model_element_links" USING btree ("tenant_id","drawing_id","element_id","subject_type","subject_id") WHERE "model_element_links"."removed_at" is null;
--> statement-breakpoint
CREATE INDEX "model_element_links_drawing_idx" ON "model_element_links" USING btree ("tenant_id","project_id","drawing_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "model_element_links" AS PERMISSIVE FOR ALL TO "pm_app" USING ("model_element_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "model_element_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("model_element_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "model_element_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "model_link_of_a_held_drawing" ON "model_element_links" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from "drawing_revisions" where "drawing_revisions"."tenant_id" = "model_element_links"."tenant_id" and "drawing_revisions"."drawing_id" = "model_element_links"."drawing_id"));
--> statement-breakpoint
CREATE POLICY "model_link_owner_insert" ON "model_element_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("model_element_links"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from "drawing_revisions" where "drawing_revisions"."tenant_id" = "model_element_links"."tenant_id" and "drawing_revisions"."id" = "model_element_links"."revision_id" and "drawing_revisions"."drawing_id" = "model_element_links"."drawing_id" and "drawing_revisions"."seq" = "model_element_links"."revision_seq"));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "model_element_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "model_element_links" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "model_element_links" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
-- The owner of the table is held to the policies too.
ALTER TABLE "model_element_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A link is never moved to another element or record: it is removed and another one made.
GRANT SELECT, INSERT ON "model_element_links" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("removed_at", "removed_by", "row_version") ON "model_element_links" TO "pm_app";
