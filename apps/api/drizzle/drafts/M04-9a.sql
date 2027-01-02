-- M04-9a: what an authority calls a project, written by the host at set-up and sealed into a
-- progress report. All absent until written. Rollback: the release before this one does not read
-- the columns, and its inserts leave them at their defaults.
ALTER TABLE "projects" ADD COLUMN "plot_number" text;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "area" text;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "permit_reference" text;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "registration_reference" text;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "references_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_references_length" CHECK (coalesce(length(btrim("projects"."plot_number")), 1) between 1 and 100 and coalesce(length(btrim("projects"."area")), 1) between 1 and 100 and coalesce(length(btrim("projects"."permit_reference")), 1) between 1 and 100 and coalesce(length(btrim("projects"."registration_reference")), 1) between 1 and 100);
