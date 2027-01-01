-- M04-4a: the read model of the S-curve (design live-progress-report.md §3.4, §8.3).
-- Prerequisites: role pm_app. Rollback: drop the table; the ledger is the source and the nightly
-- reconcile builds it again.

CREATE TABLE "progress_series_leaf" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"claimed_weeks" date[] NOT NULL,
	"claimed_ppm" integer[] NOT NULL,
	"certified_weeks" date[] NOT NULL,
	"certified_ppm" integer[] NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "progress_series_leaf_pk" PRIMARY KEY("tenant_id","wbs_node_id"),
	CONSTRAINT "progress_series_leaf_claimed" CHECK (cardinality("progress_series_leaf"."claimed_weeks") = cardinality("progress_series_leaf"."claimed_ppm")),
	CONSTRAINT "progress_series_leaf_certified" CHECK (cardinality("progress_series_leaf"."certified_weeks") = cardinality("progress_series_leaf"."certified_ppm"))
);
--> statement-breakpoint
ALTER TABLE "progress_series_leaf" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_series_leaf" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_series_leaf" ADD CONSTRAINT "progress_series_leaf_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "progress_series_leaf_project_idx" ON "progress_series_leaf" USING btree ("tenant_id","project_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_series_leaf" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_series_leaf"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_series_leaf"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_series_leaf"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_series_leaf"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- A derived row is written and rewritten, never removed, and its keys never move.
GRANT SELECT, INSERT ON "progress_series_leaf" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("claimed_weeks", "claimed_ppm", "certified_weeks", "certified_ppm", "computed_at")
	ON "progress_series_leaf" TO "pm_app";
