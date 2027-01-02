-- P-PAYTERMS: the pay terms of a worker (design payroll.md section 12). Additive: one table,
-- private to the employing company, that is only ever added to. Number it after P-PAYRUN, whose
-- unique key on person_record it uses.
-- Rollback: revert the code and leave the table; nothing else reads it.
CREATE TABLE "pay_profile" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"effective_from" date NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"daily_minutes" integer NOT NULL,
	"rest_day" integer NOT NULL,
	"shift_worker" boolean NOT NULL,
	"unpaid_break_minutes" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	"trace_salt" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "pay_profile_revision_unique" UNIQUE("tenant_id","owner_org_id","worker_id","revision"),
	CONSTRAINT "pay_profile_own_employee" CHECK ("pay_profile"."employer_org_id" = "pay_profile"."owner_org_id"),
	CONSTRAINT "pay_profile_revision_positive" CHECK ("pay_profile"."revision" > 0),
	CONSTRAINT "pay_profile_month_first_day" CHECK (extract(day from "pay_profile"."effective_from") = 1),
	CONSTRAINT "pay_profile_dates_ordered" CHECK ("pay_profile"."end_date" is null or "pay_profile"."end_date" >= "pay_profile"."start_date"),
	CONSTRAINT "pay_profile_daily_minutes" CHECK ("pay_profile"."daily_minutes" between 60 and 720),
	CONSTRAINT "pay_profile_rest_day" CHECK ("pay_profile"."rest_day" between 1 and 7),
	CONSTRAINT "pay_profile_break" CHECK ("pay_profile"."unpaid_break_minutes" between 0 and 180),
	CONSTRAINT "pay_profile_sealed_size" CHECK (octet_length("pay_profile"."sealed") between 30 and 2000),
	CONSTRAINT "pay_profile_salt" CHECK ("pay_profile"."trace_salt" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "pay_profile" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_profile" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_profile" ADD CONSTRAINT "pay_profile_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_profile" ADD CONSTRAINT "pay_profile_person_fk" FOREIGN KEY ("tenant_id","owner_org_id","employer_org_id","worker_id","person_id") REFERENCES "public"."person_record"("tenant_id","owner_org_id","employer_org_id","worker_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_profile" AS PERMISSIVE FOR ALL TO "pm_app" USING ("pay_profile"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("pay_profile"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "pay_profile" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("pay_profile"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("pay_profile"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
-- A change is a new revision: nothing is edited or deleted.
GRANT SELECT, INSERT ON "pay_profile" TO "pm_app";
