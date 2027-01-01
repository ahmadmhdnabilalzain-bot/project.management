-- Saved versions of the programme (design docs/design/programme.md §4). Class WSH, written once.
-- Forward only. Rollback: DROP TABLE programme_version_activity, programme_version;
CREATE TABLE "programme_version" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"number" integer NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"data_date" date,
	"project_finish" date,
	"saved_by" uuid NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_version_pk" PRIMARY KEY("tenant_id","project_id","id"),
	CONSTRAINT "programme_version_number_uq" UNIQUE("tenant_id","project_id","number")
);
--> statement-breakpoint
ALTER TABLE "programme_version" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "programme_version_activity" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"responsible_org_id" uuid,
	"early_start" date NOT NULL,
	"early_finish" date NOT NULL,
	"total_float_days" integer,
	CONSTRAINT "programme_version_activity_pk" PRIMARY KEY("tenant_id","project_id","version_id","activity_id")
);
--> statement-breakpoint
ALTER TABLE "programme_version_activity" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "programme_version" ADD CONSTRAINT "programme_version_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_version" ADD CONSTRAINT "programme_version_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_version" ADD CONSTRAINT "programme_version_author_fk" FOREIGN KEY ("tenant_id","saved_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_version_activity" ADD CONSTRAINT "programme_version_activity_version_fk" FOREIGN KEY ("tenant_id","project_id","version_id") REFERENCES "public"."programme_version"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_version" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_version"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_version"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_version_activity" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_version_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_version_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_version_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_version_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "programme_version" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "programme_version_activity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A version is what was true then: never changed, never removed.
GRANT SELECT, INSERT ON "programme_version", "programme_version_activity" TO "pm_app";
