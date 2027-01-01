-- P-ENG2: a project may publish its own version of a workflow template (ADR-0014 D3, ER-5).
-- Rollback: drop the column; every existing row stays tenant-wide.
ALTER TABLE "workflow_template_version" ADD COLUMN "scope_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "workflow_template_version" ADD CONSTRAINT "workflow_template_version_scope_project_fk"
  FOREIGN KEY ("tenant_id", "scope_project_id") REFERENCES "public"."projects"("tenant_id", "id");
--> statement-breakpoint
CREATE INDEX "workflow_template_version_scope_idx" ON "workflow_template_version"
  USING btree ("tenant_id", "scope_project_id", "template_key");
