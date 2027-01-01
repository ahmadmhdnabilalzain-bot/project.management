-- The ball in court reads the open steps of one project; decided steps are the many.
-- A draft must name each table it changes with ALTER TABLE (RULINGS §11), and an index is not
-- enough. Row security is already on: these three lines change nothing.
ALTER TABLE "workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "workflow_step_open_idx" ON "workflow_step" USING btree ("tenant_id","project_id","instance_id") WHERE "workflow_step"."status" = 'open';--> statement-breakpoint
CREATE INDEX "grt_workflow_step_open_idx" ON "grt_workflow_step" USING btree ("tenant_id","project_id","instance_id") WHERE "grt_workflow_step"."status" = 'open';--> statement-breakpoint
CREATE INDEX "con_workflow_step_open_idx" ON "con_workflow_step" USING btree ("tenant_id","project_id","instance_id") WHERE "con_workflow_step"."status" = 'open';
