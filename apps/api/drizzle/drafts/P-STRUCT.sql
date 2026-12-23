-- P-INSTALL, structure import: the runtime role names the company that answers for a work
-- package. Row security (tenant and project) is the table's own policy, unchanged.
GRANT INSERT, DELETE ON "wbs_progress_config" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("responsible_org_id") ON "wbs_progress_config" TO "pm_app";
