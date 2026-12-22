-- Slice P-DCMT: the comment of a decision. It lives on the decision row, so it is as visible and as
-- fixed as the decision: the same policies and the same append-only triggers.
ALTER TABLE "workflow_decision" ADD COLUMN "comment" text;
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD COLUMN "comment" text;
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD COLUMN "comment" text;
--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD CONSTRAINT "workflow_decision_comment_length" CHECK ("workflow_decision"."comment" is null or ("workflow_decision"."has_text" and char_length("workflow_decision"."comment") between 1 and 4000));
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD CONSTRAINT "grt_workflow_decision_comment_length" CHECK ("grt_workflow_decision"."comment" is null or ("grt_workflow_decision"."has_text" and char_length("grt_workflow_decision"."comment") between 1 and 4000));
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD CONSTRAINT "con_workflow_decision_comment_length" CHECK ("con_workflow_decision"."comment" is null or ("con_workflow_decision"."has_text" and char_length("con_workflow_decision"."comment") between 1 and 4000));
