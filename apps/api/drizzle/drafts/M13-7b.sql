-- M13-7b: a subcontract variation is sent to assessment and numbered. Needs M13-7a.
-- Rollback: withdraw what is not a draft, then drop the three columns and restore the status check.
ALTER TABLE "subcontract_variations" ADD COLUMN "ref" text;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD COLUMN "workflow_instance_id" uuid;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD COLUMN "edited_by" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" DROP CONSTRAINT "subcontract_variations_status_valid";
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_status_valid" CHECK ("subcontract_variations"."status" in ('draft', 'under_assessment', 'returned', 'approved', 'rejected', 'withdrawn'));
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_sent_has_number" CHECK ("subcontract_variations"."status" in ('draft', 'withdrawn') or "subcontract_variations"."ref" is not null);
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_ref_uq" UNIQUE("tenant_id","contract_id","ref");
--> statement-breakpoint
ALTER POLICY "subcontract_variation_update" ON "subcontract_variations" TO "pm_app" USING ("subcontract_variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "subcontract_variations"."status" not in ('approved', 'withdrawn')) WITH CHECK ("subcontract_variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));;
--> statement-breakpoint
GRANT UPDATE ("ref", "workflow_instance_id", "edited_by") ON "subcontract_variations" TO "pm_app";
