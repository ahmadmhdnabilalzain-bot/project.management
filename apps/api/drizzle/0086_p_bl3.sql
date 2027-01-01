-- M04-3a part 3: draft, edit and activate weight sets.
-- Forward only. Rollback: REVOKE the grants below; ALTER TABLE progress_weight_set DROP COLUMN row_version.
ALTER TABLE "progress_weight_set" ADD COLUMN "row_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
GRANT INSERT ON "progress_weight_set", "progress_weight" TO "pm_app";
--> statement-breakpoint
-- A set never changes its project, version or basis. What a draft or an active set may still
-- change is held by the trigger progress_weight_set_edit (M04-2a).
GRANT UPDATE ("status", "tree_sha256", "activated_by", "activated_at", "row_version")
	ON "progress_weight_set" TO "pm_app";
--> statement-breakpoint
-- Only a draft's rows change: the trigger progress_weight_edit refuses every other set.
GRANT UPDATE ("parent_node_id", "weight_bp", "nano"), DELETE ON "progress_weight" TO "pm_app";
