-- M07-3b: files of a material inspection, behind record grants of their own (`mir`). Applies after
-- M07-2b and M07-3a. Restore: before any file is added, drop the table; afterwards, restore the
-- pre-migration backup.
CREATE TABLE "inspection_material_attempt_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" ADD CONSTRAINT "inspection_material_attempt_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" ADD CONSTRAINT "inspection_material_attempt_files_attempt_fk" FOREIGN KEY ("tenant_id","project_id","id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_material_attempt_files" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_material_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_material_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_material_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_material_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "inspection_material_attempt_files" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("inspection_material_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "inspection_material_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "inspection_material_attempt_files"."tenant_id"
        and "record_party_grant"."project_id" = "inspection_material_attempt_files"."project_id"
        and "record_party_grant"."record_type" = 'mir'
        and "record_party_grant"."record_id" = "inspection_material_attempt_files"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("inspection_material_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_material_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "inspection_material_attempt_files" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("inspection_material_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_material_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "inspection_material_attempt_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "inspection_material_attempt_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "inspection_material_attempt_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('inspection_material_attempt_files'::regclass, 'mir');
--> statement-breakpoint
-- The row says nothing and never changes.
GRANT SELECT, INSERT ON "inspection_material_attempt_files" TO "pm_app";
--> statement-breakpoint
-- Data. Attempts made before this migration get their set, and the grants the create and the send
-- would have given. The tables are FORCE ROW LEVEL SECURITY and their owner has no BYPASSRLS, so
-- FORCE is lifted and put back in this same transaction (as in 0084): do not split this file.
ALTER TABLE "record_party_grant" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_requests" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_attempts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "inspection_material_attempt_files" ("id", "tenant_id", "project_id")
SELECT a.id, a.tenant_id, a.project_id FROM "inspection_attempts" a
JOIN "inspection_requests" r ON r.tenant_id = a.tenant_id AND r.id = a.request_id
WHERE r.kind = 'material';--> statement-breakpoint
INSERT INTO "record_party_grant"
  ("tenant_id", "project_id", "record_type", "record_id", "org_id", "grant_role", "granted_by_org_id")
SELECT a.tenant_id, a.project_id, 'mir', a.id, r.owner_org_id, 'originator', r.owner_org_id
FROM "inspection_attempts" a
JOIN "inspection_requests" r ON r.tenant_id = a.tenant_id AND r.id = a.request_id
WHERE r.kind = 'material';--> statement-breakpoint
-- A sent attempt: the inspecting consultant reviews, the other main consultants read.
INSERT INTO "record_party_grant"
  ("tenant_id", "project_id", "record_type", "record_id", "org_id", "grant_role", "granted_by_org_id")
SELECT DISTINCT a.tenant_id, a.project_id, 'mir', a.id, p.organisation_id,
  CASE WHEN p.organisation_id = r.counterpart_org_id THEN 'reviewer' ELSE 'copy' END, r.owner_org_id
FROM "inspection_attempts" a
JOIN "inspection_requests" r ON r.tenant_id = a.tenant_id AND r.id = a.request_id
JOIN "participants" p ON p.tenant_id = a.tenant_id AND p.project_id = a.project_id
  AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
  AND (p.organisation_id = r.counterpart_org_id OR p.party_type = ANY (ARRAY['lead_consultant', 'supervision_consultant']))
WHERE r.kind = 'material' AND a.submitted_at IS NOT NULL AND p.organisation_id <> r.owner_org_id;--> statement-breakpoint
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_material_attempt_files" FORCE ROW LEVEL SECURITY;
