-- Slice P-ENG2: the record hooks. Who acted in earlier instances of a record, so maker-checker holds
-- across a restart, and the template version of each step's cycle, so a repeated request is judged
-- as it was.
--
-- Existing steps take the version their instance runs. As in 0014, FORCE ROW LEVEL SECURITY and the
-- closed-instance guard of the steps are off for this transaction only. A step of an earlier cycle
-- has no known version, so the migration stops and changes nothing; none exists while no module uses
-- the engine.
ALTER TABLE "workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_prior_actors_array" CHECK (jsonb_typeof("workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_prior_actors_array" CHECK (jsonb_typeof("grt_workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_prior_actors_array" CHECK (jsonb_typeof("con_workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" DISABLE TRIGGER "workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" DISABLE TRIGGER "grt_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "con_workflow_step" DISABLE TRIGGER "con_workflow_step_parent_open";
--> statement-breakpoint
UPDATE "workflow_step" step SET "template_version" = instance."template_version"
  FROM "workflow_instance" instance
 WHERE instance.tenant_id = step.tenant_id AND instance.id = step.instance_id
   AND instance.cycle = step.cycle;
--> statement-breakpoint
UPDATE "grt_workflow_step" step SET "template_version" = instance."template_version"
  FROM "grt_workflow_instance" instance
 WHERE instance.tenant_id = step.tenant_id AND instance.id = step.instance_id
   AND instance.cycle = step.cycle;
--> statement-breakpoint
UPDATE "con_workflow_step" step SET "template_version" = instance."template_version"
  FROM "con_workflow_instance" instance
 WHERE instance.tenant_id = step.tenant_id AND instance.id = step.instance_id
   AND instance.cycle = step.cycle;
--> statement-breakpoint
ALTER TABLE "workflow_step" ENABLE TRIGGER "workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE TRIGGER "grt_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE TRIGGER "con_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
