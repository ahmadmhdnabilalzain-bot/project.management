-- Company accounts, slice A2b: a company's own books and its chart of accounts
-- (docs/design/company-accounts.md). Both tables are private to the owning company (class PRV, no
-- project line).
--
-- Rollback: drop "ledger_account" and then "company_books". Both are new and nothing else reads
-- them; once a company has opened its books, dropping them loses its chart.
CREATE TABLE "company_books" (
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"first_month" text NOT NULL,
	"year_start_month" smallint NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_by_user_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "company_books_pkey" PRIMARY KEY("tenant_id","owner_org_id"),
	CONSTRAINT "company_books_first_month_format" CHECK ("company_books"."first_month" ~ '^(19|20|21)[0-9]{2}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "company_books_year_start_month" CHECK ("company_books"."year_start_month" between 1 and 12),
	CONSTRAINT "company_books_row_version_positive" CHECK ("company_books"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "company_books" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ledger_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"type" text NOT NULL,
	"control" text,
	"requires_project" boolean DEFAULT false NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ledger_account_code_unique" UNIQUE("tenant_id","owner_org_id","code"),
	CONSTRAINT "ledger_account_type_valid" CHECK ("ledger_account"."type" in ('asset', 'liability', 'equity', 'income', 'expense')),
	CONSTRAINT "ledger_account_control_valid" CHECK ("ledger_account"."control" is null or "ledger_account"."control" in ('receivable', 'payable', 'bank', 'output_tax', 'input_tax', 'retained_earnings')),
	CONSTRAINT "ledger_account_control_type" CHECK ("ledger_account"."control" is null or ("ledger_account"."control", "ledger_account"."type") in (('receivable', 'asset'), ('payable', 'liability'), ('bank', 'asset'), ('output_tax', 'liability'), ('input_tax', 'asset'), ('retained_earnings', 'equity'))),
	CONSTRAINT "ledger_account_text_length" CHECK (char_length("ledger_account"."code") between 1 and 20 and char_length("ledger_account"."name_en") between 1 and 120 and char_length("ledger_account"."name_ar") between 1 and 120),
	CONSTRAINT "ledger_account_row_version_positive" CHECK ("ledger_account"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "ledger_account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company_books" ADD CONSTRAINT "company_books_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_books" ADD CONSTRAINT "company_books_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_books_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."company_books"("tenant_id","owner_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_account_one_retained_earnings" ON "ledger_account" USING btree ("tenant_id","owner_org_id") WHERE "ledger_account"."control" = 'retained_earnings';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "company_books" AS PERMISSIVE FOR ALL TO "pm_app" USING ("company_books"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("company_books"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "company_books" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("company_books"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("company_books"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "company_books" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ledger_account" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ledger_account"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ledger_account"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "ledger_account" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ledger_account"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("ledger_account"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "ledger_account" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE: an account is closed, never removed. Code, type and control kind never change, and the
-- books' first month and year start are set once.
GRANT SELECT, INSERT ON "company_books" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "ledger_account" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("name_en", "name_ar", "requires_project", "closed", "updated_at", "updated_by", "row_version") ON "ledger_account" TO "pm_app";
