-- P-CONNUM: the counter of one contract's own record series (CON). Needs the contracts tables only.
-- Rollback: DROP TABLE "contract_number_counter"; it is new, and no number has been taken from it
-- until a record that uses it exists.
CREATE TABLE "contract_number_counter" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"series" text NOT NULL,
	"next_value" bigint NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_number_counter_pk" PRIMARY KEY("tenant_id","contract_id","series"),
	CONSTRAINT "contract_number_counter_series_valid" CHECK ("contract_number_counter"."series" ~ '^[A-Z][A-Z0-9]{1,9}$'),
	CONSTRAINT "contract_number_counter_next_value_positive" CHECK ("contract_number_counter"."next_value" >= 2)
);
--> statement-breakpoint
ALTER TABLE "contract_number_counter" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contract_number_counter" ADD CONSTRAINT "contract_number_counter_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contract_number_counter" ADD CONSTRAINT "contract_number_counter_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_number_counter" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_number_counter"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_number_counter"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_number_counter"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_number_counter"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_number_counter" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "contract_number_counter" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
ALTER TABLE "contract_number_counter" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "contract_number_counter" FROM "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "contract_number_counter" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("next_value", "row_version", "updated_at") ON "contract_number_counter" TO "pm_app";
