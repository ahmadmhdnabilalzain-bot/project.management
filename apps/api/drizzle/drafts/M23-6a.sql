-- M23-6a: the transmittal of a send to a subcontractor. Forward only; needs M02-8a.
-- Restore: ALTER TABLE "submittal_sends" DROP COLUMN "transmittal_id".
ALTER TABLE "submittal_sends" ADD COLUMN "transmittal_id" uuid;
--> statement-breakpoint
ALTER TABLE "submittal_sends" ADD CONSTRAINT "submittal_sends_transmittal_fk" FOREIGN KEY ("tenant_id","project_id","transmittal_id") REFERENCES "public"."transmittals"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
