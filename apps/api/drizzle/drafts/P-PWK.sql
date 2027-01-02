-- The weekly plan of the programme (design docs/design/programme.md §6). Class WSH.
-- Forward only. Rollback: DROP TABLE programme_commitment;
CREATE TABLE "programme_commitment" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"activity_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"company_org_id" uuid NOT NULL,
	"note" text,
	"is_done" boolean,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"marked_by" uuid,
	"marked_at" timestamp with time zone,
	"earlier_answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "programme_commitment_pk" PRIMARY KEY("tenant_id","project_id","id"),
	CONSTRAINT "programme_commitment_once_uq" UNIQUE("tenant_id","project_id","week_start","activity_id","company_org_id"),
	CONSTRAINT "programme_commitment_monday" CHECK (extract(isodow from "programme_commitment"."week_start") = 1),
	CONSTRAINT "programme_commitment_reason" CHECK (("programme_commitment"."is_done" is false) = ("programme_commitment"."reason" is not null)),
	CONSTRAINT "programme_commitment_marked" CHECK (("programme_commitment"."is_done" is null) = ("programme_commitment"."marked_by" is null) and ("programme_commitment"."is_done" is null) = ("programme_commitment"."marked_at" is null))
);
--> statement-breakpoint
ALTER TABLE "programme_commitment" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "programme_commitment" ADD CONSTRAINT "programme_commitment_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_commitment" ADD CONSTRAINT "programme_commitment_company_fk" FOREIGN KEY ("tenant_id","company_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_commitment" ADD CONSTRAINT "programme_commitment_author_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "programme_commitment" ADD CONSTRAINT "programme_commitment_marker_fk" FOREIGN KEY ("tenant_id","marked_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_commitment" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_commitment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_commitment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_commitment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_commitment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "programme_commitment" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- What was committed stays as it was; only its answer is written afterwards.
GRANT SELECT, INSERT, DELETE ON "programme_commitment" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("is_done", "reason", "marked_by", "marked_at", "earlier_answers") ON "programme_commitment" TO "pm_app";
