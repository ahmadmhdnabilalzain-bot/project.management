-- Slice P-ENG2: the record hooks. Who acted in earlier instances of a record, so maker-checker holds
-- across a restart, and the template version of each step's cycle, so a repeated request is judged
-- as it was. No record module is connected to the engine yet, so these tables are empty.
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
ALTER TABLE "workflow_step" ADD COLUMN "template_version" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "template_version" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "template_version" integer NOT NULL;
