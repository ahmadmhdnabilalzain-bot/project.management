CREATE TABLE "contract_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"on_date" date NOT NULL,
	"note" text,
	"recorded_by_participant_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_event_kind_valid" CHECK ("contract_event"."kind" in ('site_possession', 'commencement', 'taking_over'))
);
--> statement-breakpoint
ALTER TABLE "contract_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contract_money_term" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"key" text NOT NULL,
	"basis_points" integer,
	"amount_minor" bigint,
	"currency" text,
	"effective_from" date NOT NULL,
	"clause" text NOT NULL,
	"entered_by_participant_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_money_term_key_valid" CHECK ("contract_money_term"."key" in ('retention_rate', 'retention_cap_rate', 'advance_rate', 'delay_damages_cap_rate', 'delay_damages_per_day', 'minimum_certificate')),
	CONSTRAINT "contract_money_term_value_of_its_key" CHECK (("contract_money_term"."key" in ('retention_rate', 'retention_cap_rate', 'advance_rate', 'delay_damages_cap_rate')) = ("contract_money_term"."basis_points" is not null) and ("contract_money_term"."basis_points" is null) = ("contract_money_term"."amount_minor" is not null) and ("contract_money_term"."amount_minor" is null) = ("contract_money_term"."currency" is null)),
	CONSTRAINT "contract_money_term_rate_range" CHECK ("contract_money_term"."basis_points" between 0 and 10000),
	CONSTRAINT "contract_money_term_not_negative" CHECK ("contract_money_term"."amount_minor" >= 0),
	CONSTRAINT "contract_money_term_currency_valid" CHECK ("contract_money_term"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "contract_money_term" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contract_notice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"clause" text NOT NULL,
	"served_on" date NOT NULL,
	"served_by_participant_id" uuid NOT NULL,
	"served_to_participant_ids" uuid[] NOT NULL,
	"reply_period" text,
	"reply_due_on" date,
	"status" text DEFAULT 'open' NOT NULL,
	"closed_on" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_notice_number_uq" UNIQUE("tenant_id","contract_id","number"),
	CONSTRAINT "contract_notice_kind_valid" CHECK ("contract_notice"."kind" in ('claim', 'delay', 'payment', 'suspension', 'hindrance', 'quantity_excess', 'other')),
	CONSTRAINT "contract_notice_status_valid" CHECK ("contract_notice"."status" in ('open', 'replied', 'withdrawn')),
	CONSTRAINT "contract_notice_reply_period_valid" CHECK ("contract_notice"."reply_period" in ('claim_notice_period_days', 'detailed_claim_period_days', 'notice_reply_period_days', 'certification_period_days', 'payment_period_days', 'time_for_completion_days')),
	CONSTRAINT "contract_notice_due_with_period" CHECK (("contract_notice"."reply_period" is null) = ("contract_notice"."reply_due_on" is null)),
	CONSTRAINT "contract_notice_closed_has_date" CHECK (("contract_notice"."status" = 'open') = ("contract_notice"."closed_on" is null)),
	CONSTRAINT "contract_notice_closed_after_served" CHECK ("contract_notice"."closed_on" >= "contract_notice"."served_on"),
	CONSTRAINT "contract_notice_recipients" CHECK (cardinality("contract_notice"."served_to_participant_ids") between 1 and 8)
);
--> statement-breakpoint
ALTER TABLE "contract_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contract_term" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"key" text NOT NULL,
	"days" integer,
	"text_value" text,
	"effective_from" date NOT NULL,
	"clause" text NOT NULL,
	"entered_by_participant_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_term_key_valid" CHECK ("contract_term"."key" in ('claim_notice_period_days', 'detailed_claim_period_days', 'notice_reply_period_days', 'certification_period_days', 'payment_period_days', 'time_for_completion_days', 'payment_due_basis', 'governing_law', 'dispute_forum')),
	CONSTRAINT "contract_term_value_of_its_key" CHECK (("contract_term"."key" in ('claim_notice_period_days', 'detailed_claim_period_days', 'notice_reply_period_days', 'certification_period_days', 'payment_period_days', 'time_for_completion_days')) = ("contract_term"."days" is not null) and ("contract_term"."days" is null) = ("contract_term"."text_value" is not null)),
	CONSTRAINT "contract_term_days_positive" CHECK ("contract_term"."days" > 0)
);
--> statement-breakpoint
ALTER TABLE "contract_term" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_event" ADD CONSTRAINT "contract_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_event" ADD CONSTRAINT "contract_event_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_event" ADD CONSTRAINT "contract_event_recorded_by_fk" FOREIGN KEY ("tenant_id","project_id","recorded_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_money_term" ADD CONSTRAINT "contract_money_term_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_money_term" ADD CONSTRAINT "contract_money_term_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_money_term" ADD CONSTRAINT "contract_money_term_entered_by_fk" FOREIGN KEY ("tenant_id","project_id","entered_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_notice" ADD CONSTRAINT "contract_notice_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_notice" ADD CONSTRAINT "contract_notice_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_notice" ADD CONSTRAINT "contract_notice_served_by_fk" FOREIGN KEY ("tenant_id","project_id","served_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_term" ADD CONSTRAINT "contract_term_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_term" ADD CONSTRAINT "contract_term_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_term" ADD CONSTRAINT "contract_term_entered_by_fk" FOREIGN KEY ("tenant_id","project_id","entered_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_event_contract_idx" ON "contract_event" USING btree ("tenant_id","project_id","contract_id");--> statement-breakpoint
CREATE INDEX "contract_money_term_contract_idx" ON "contract_money_term" USING btree ("tenant_id","project_id","contract_id","key");--> statement-breakpoint
CREATE INDEX "contract_notice_served_idx" ON "contract_notice" USING btree ("tenant_id","project_id","served_on");--> statement-breakpoint
CREATE INDEX "contract_term_contract_idx" ON "contract_term" USING btree ("tenant_id","project_id","contract_id","key");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_event" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_event" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_event"."tenant_id" and c.contract_id = "contract_event"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_event"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_event"."tenant_id" and c.contract_id = "contract_event"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_event"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "contract_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_event"."tenant_id" and c.contract_id = "contract_event"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_event"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "contract_event"."recorded_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_money_term" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_money_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_money_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_money_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_money_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_money_term" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_money_term"."tenant_id" and c.contract_id = "contract_money_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_money_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_money_term"."tenant_id" and c.contract_id = "contract_money_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_money_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "contract_money_term" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_money_term"."tenant_id" and c.contract_id = "contract_money_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_money_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_money_term"."tenant_id" and c.contract_id = "contract_money_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_money_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "contract_money_term" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_money_term"."tenant_id" and c.contract_id = "contract_money_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_money_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "contract_money_term"."entered_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_notice" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_notice" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_notice"."tenant_id" and c.contract_id = "contract_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_notice"."tenant_id" and c.contract_id = "contract_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "contract_notice" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_notice"."tenant_id" and c.contract_id = "contract_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "contract_notice"."served_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid and "contract_notice"."served_by_participant_id" <> all("contract_notice"."served_to_participant_ids") and not exists (select 1 from unnest("contract_notice"."served_to_participant_ids") as recipient(id) where not exists (select 1 from contract_party other where other.tenant_id = "contract_notice"."tenant_id" and other.contract_id = "contract_notice"."contract_id" and other.participant_id = recipient.id)));--> statement-breakpoint
CREATE POLICY "con_party_update" ON "contract_notice" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_notice"."tenant_id" and c.contract_id = "contract_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and nullif(current_setting('app.participant_id', true), '')::uuid = any(array_prepend("contract_notice"."served_by_participant_id", "contract_notice"."served_to_participant_ids"))) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_notice"."tenant_id" and c.contract_id = "contract_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and nullif(current_setting('app.participant_id', true), '')::uuid = any(array_prepend("contract_notice"."served_by_participant_id", "contract_notice"."served_to_participant_ids")));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_term" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_term" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_term"."tenant_id" and c.contract_id = "contract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_term"."tenant_id" and c.contract_id = "contract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "contract_term" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_term"."tenant_id" and c.contract_id = "contract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "contract_term"."entered_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
CREATE TRIGGER "contract_notice_bump_row_version" BEFORE UPDATE ON "contract_notice"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "contract_term" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_money_term" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_notice" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Terms and events are never changed or removed: a correction is a new row.
GRANT SELECT, INSERT ON "contract_term", "contract_money_term", "contract_notice", "contract_event" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "closed_on", "row_version", "updated_at") ON "contract_notice" TO "pm_app";
