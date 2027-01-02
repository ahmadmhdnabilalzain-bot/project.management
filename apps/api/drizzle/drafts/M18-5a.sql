ALTER TABLE "inspection_attempts" ADD COLUMN "checklist_version_id" uuid;--> statement-breakpoint
ALTER TABLE "form_version" ADD CONSTRAINT "form_version_tenant_id_uq" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "inspection_attempts" ADD CONSTRAINT "inspection_attempts_checklist_version_fk" FOREIGN KEY ("tenant_id","checklist_version_id") REFERENCES "public"."form_version"("tenant_id","id") ON DELETE restrict;
