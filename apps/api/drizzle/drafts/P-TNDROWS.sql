-- What the opening writes (design tender.md 4.5 and 4.6 step 4): the opened content of each bid,
-- the opening record, and the one function that may write them. Needs P-TNDOPEN and P-AUDITPRIV,
-- and the M14 drafts before them. Restore: drop the function, the triggers and the six tables, put
-- the status constraint, "seal_lock" and the replaced functions back as before.
ALTER TABLE "audit_release" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_envelopes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bids" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_party" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_opening_confirmations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_openings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bid_boq_lines" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"unit_rate_minor" bigint,
	"unpriced_reason" text,
	"currency" char(3) DEFAULT 'AED' NOT NULL,
	CONSTRAINT "bid_boq_lines_pk" PRIMARY KEY("tenant_id","bid_id","item_id"),
	CONSTRAINT "bid_boq_lines_rate_or_reason" CHECK (num_nonnulls("bid_boq_lines"."unit_rate_minor", "bid_boq_lines"."unpriced_reason") = 1)
);--> statement-breakpoint
ALTER TABLE "bid_boq_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_boq_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bid_qualifications" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "bid_qualifications_pk" PRIMARY KEY("tenant_id","bid_id","position")
);--> statement-breakpoint
ALTER TABLE "bid_qualifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_qualifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bid_securities" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'AED' NOT NULL,
	"valid_until" date NOT NULL,
	CONSTRAINT "bid_securities_pk" PRIMARY KEY("tenant_id","bid_id")
);--> statement-breakpoint
ALTER TABLE "bid_securities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_securities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bid_technical_answers" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"method_statement" text,
	"key_people" text,
	"duration_days" integer,
	"pass_fail" jsonb NOT NULL,
	CONSTRAINT "bid_technical_answers_pk" PRIMARY KEY("tenant_id","bid_id")
);--> statement-breakpoint
ALTER TABLE "bid_technical_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_technical_answers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tender_opening_entries" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"opening_id" uuid NOT NULL,
	"serial_no" integer NOT NULL,
	"received_at" timestamp (3) with time zone NOT NULL,
	"documents_complete" boolean,
	"bond_status" text NOT NULL,
	"unpriced_item_count" integer NOT NULL,
	"reservation_count" integer NOT NULL,
	CONSTRAINT "tender_opening_entries_pk" PRIMARY KEY("tenant_id","opening_id","bid_id"),
	CONSTRAINT "tender_opening_entries_bond_valid" CHECK ("tender_opening_entries"."bond_status" in ('valid', 'expired', 'missing', 'not_required'))
);--> statement-breakpoint
ALTER TABLE "tender_opening_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_opening_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tender_opening_entries_commercial" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"opening_id" uuid NOT NULL,
	"total_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'AED' NOT NULL,
	CONSTRAINT "tender_opening_entries_commercial_pk" PRIMARY KEY("tenant_id","opening_id","bid_id")
);--> statement-breakpoint
ALTER TABLE "tender_opening_entries_commercial" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_opening_entries_commercial" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenders" DROP CONSTRAINT "tenders_status_valid";--> statement-breakpoint
ALTER TABLE "bid_boq_lines" ADD CONSTRAINT "bid_boq_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_boq_lines" ADD CONSTRAINT "bid_boq_lines_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_qualifications" ADD CONSTRAINT "bid_qualifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_qualifications" ADD CONSTRAINT "bid_qualifications_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_securities" ADD CONSTRAINT "bid_securities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_securities" ADD CONSTRAINT "bid_securities_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_technical_answers" ADD CONSTRAINT "bid_technical_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_technical_answers" ADD CONSTRAINT "bid_technical_answers_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries" ADD CONSTRAINT "tender_opening_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries" ADD CONSTRAINT "tender_opening_entries_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries" ADD CONSTRAINT "tender_opening_entries_opening_fk" FOREIGN KEY ("tenant_id","tender_id","opening_id") REFERENCES "public"."tender_openings"("tenant_id","tender_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries_commercial" ADD CONSTRAINT "tender_opening_entries_commercial_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries_commercial" ADD CONSTRAINT "tender_opening_entries_commercial_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_opening_entries_commercial" ADD CONSTRAINT "tender_opening_entries_commercial_opening_fk" FOREIGN KEY ("tenant_id","tender_id","opening_id") REFERENCES "public"."tender_openings"("tenant_id","tender_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_status_valid" CHECK ("tenders"."status" in ('draft', 'issued', 'closed', 'technical_opened', 'opened'));--> statement-breakpoint
CREATE POLICY "seal_read" ON "tender_party" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_party"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_boq_lines" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_boq_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_boq_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_boq_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_boq_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_boq_lines" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_boq_lines"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_boq_lines" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_boq_lines"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_boq_lines" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_boq_lines"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bid_boq_lines" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bid_boq_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_boq_lines"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "bid_boq_lines" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "bid_boq_lines"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_qualifications" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_qualifications"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_qualifications"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_qualifications"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_qualifications"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_qualifications" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_qualifications"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_qualifications" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_qualifications"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_qualifications" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_qualifications"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bid_qualifications" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bid_qualifications"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_qualifications"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "bid_qualifications" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "bid_qualifications"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_securities" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_securities"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_securities"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_securities"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_securities"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_securities" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_securities"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_securities" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_securities"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_securities" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_securities"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bid_securities" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bid_securities"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_securities"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "bid_securities" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "bid_securities"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_technical_answers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_technical_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_technical_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_technical_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_technical_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_technical_answers" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_technical_answers"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_technical_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_technical_answers"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_technical_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_technical_answers"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bid_technical_answers" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bid_technical_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_technical_answers"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "bid_technical_answers" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "bid_technical_answers"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "definer_read" ON "tender_opening_confirmations" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_opening_confirmations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_confirmations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_opening_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_opening_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_opening_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_opening_entries" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_opening_entries"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_opening_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_opening_entries"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_opening_entries" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_opening_entries"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "tender_opening_entries" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("tender_opening_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_opening_entries_commercial" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_opening_entries_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_opening_entries_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_opening_entries_commercial" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_opening_entries_commercial"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_opening_entries_commercial" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_opening_entries_commercial"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_opening_entries_commercial" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_opening_entries_commercial"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_insert" ON "tender_opening_entries_commercial" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("tender_opening_entries_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_opening_entries_commercial"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "tender_opening_entries_commercial" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "tender_opening_entries_commercial"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "definer_read" ON "tender_openings" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_openings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_openings"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_write" ON "tender_openings" AS PERMISSIVE FOR UPDATE TO "pm_seal" USING ("tender_openings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_openings"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid) WITH CHECK ("tender_openings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_openings"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_insert" ON "audit_release" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("audit_release"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "bid_technical_answers", "bid_qualifications", "bid_boq_lines", "bid_securities", "tender_opening_entries", "tender_opening_entries_commercial" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON "bid_technical_answers", "bid_qualifications", "bid_boq_lines", "bid_securities", "tender_opening_entries", "tender_opening_entries_commercial" TO "pm_app";--> statement-breakpoint
GRANT INSERT ON "bid_technical_answers", "bid_qualifications", "bid_boq_lines", "bid_securities", "tender_opening_entries", "tender_opening_entries_commercial" TO "pm_seal";--> statement-breakpoint
GRANT INSERT ("tenant_id", "release_key") ON "audit_release" TO "pm_seal";--> statement-breakpoint
GRANT SELECT ON "tender_openings", "tender_opening_confirmations" TO "pm_seal";--> statement-breakpoint
GRANT UPDATE ("status", "opened_at") ON "tender_openings" TO "pm_seal";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "tender_id", "participant_id", "role") ON "tender_party" TO "pm_seal";--> statement-breakpoint
GRANT SELECT ("envelope_mode", "min_bidders") ON "tenders" TO "pm_seal";--> statement-breakpoint
-- The sealing role may now also leave a tender opened.
ALTER POLICY "seal_lock" ON "tenders" WITH CHECK ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."status" in ('closed', 'technical_opened', 'opened'));
--> statement-breakpoint
-- Only the opening makes a tender opened, and only from closed. A tender starts as a draft.
CREATE OR REPLACE FUNCTION public.tenders_issued_frozen() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_moving text[] := ARRAY['updated_at', 'updated_by', 'row_version'];
  v_opened text[] := ARRAY['technical_opened', 'opened'];
BEGIN
  IF current_user = 'pm_seal' AND OLD.status = 'issued' AND NEW.status = 'closed'
     AND clock_timestamp() >= OLD.bid_deadline THEN
    v_moving := v_moving || ARRAY['status'];
  END IF;
  IF current_user = 'pm_seal' AND OLD.status = 'closed' AND NEW.status = ANY (v_opened) THEN
    v_moving := v_moving || ARRAY['status'];
  ELSIF OLD.status IS DISTINCT FROM NEW.status
        AND (OLD.status = ANY (v_opened) OR NEW.status = ANY (v_opened)) THEN
    RAISE EXCEPTION 'only the opening opens a tender' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'draft' AND to_jsonb(NEW) - v_moving IS DISTINCT FROM to_jsonb(OLD) - v_moving THEN
    RAISE EXCEPTION 'an issued tender does not change'
      USING ERRCODE = '23514', HINT = 'TENDER_NOT_DRAFT';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.tenders_never_start_opened() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('technical_opened', 'opened') THEN
    RAISE EXCEPTION 'only the opening opens a tender' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenders_never_start_opened() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "tenders_never_start_opened" BEFORE INSERT ON "tenders"
  FOR EACH ROW EXECUTE FUNCTION public.tenders_never_start_opened();
--> statement-breakpoint
-- The second wall: no opened row without the opening of its envelope.
CREATE FUNCTION public.tender_opened_rows_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tender_openings o
     WHERE o.tenant_id = NEW.tenant_id AND o.tender_id = NEW.tender_id AND o.status = 'opened'
       AND o.envelope_kind IN ('single', TG_ARGV[0])
  ) THEN
    RAISE EXCEPTION 'this envelope is not open' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_opened_rows_only() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "bid_technical_answers_opened_only" BEFORE INSERT ON "bid_technical_answers"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('technical');
--> statement-breakpoint
CREATE TRIGGER "tender_opening_entries_opened_only" BEFORE INSERT ON "tender_opening_entries"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('technical');
--> statement-breakpoint
CREATE TRIGGER "bid_qualifications_opened_only" BEFORE INSERT ON "bid_qualifications"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('commercial');
--> statement-breakpoint
CREATE TRIGGER "bid_boq_lines_opened_only" BEFORE INSERT ON "bid_boq_lines"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('commercial');
--> statement-breakpoint
CREATE TRIGGER "bid_securities_opened_only" BEFORE INSERT ON "bid_securities"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('commercial');
--> statement-breakpoint
CREATE TRIGGER "tender_opening_entries_commercial_opened_only" BEFORE INSERT ON "tender_opening_entries_commercial"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('commercial');
--> statement-breakpoint
-- Why this opening may not happen now, or null. Both functions below ask it, under the tender's
-- lock, so that what lets the ciphertext out and what lets the rows in cannot differ.
CREATE FUNCTION public.tender_opening_refusal(p_tender_id uuid, p_opening_id uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  t record;
  o record;
  v_count integer;
BEGIN
  SELECT t0.status, t0.bid_deadline, t0.min_bidders INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.project_id = v_project AND t0.id = p_tender_id
     FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  SELECT o0.status, o0.envelope_kind, o0.quorum_required, o0.reason INTO o
    FROM public.tender_openings o0
   WHERE o0.tenant_id = v_tenant AND o0.tender_id = p_tender_id AND o0.id = p_opening_id;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  -- Only a company that confirmed this opening completes it.
  IF NOT EXISTS (
    SELECT 1 FROM public.tender_opening_confirmations c
     WHERE c.tenant_id = v_tenant AND c.opening_id = p_opening_id
       AND c.participant_id = v_participant
  ) THEN RETURN 'missing'; END IF;
  IF o.status = 'opened' THEN RETURN 'already'; END IF;
  -- A commercial envelope waits for the technical evaluation, which is not built.
  IF o.envelope_kind = 'commercial' THEN RETURN 'not_qualified'; END IF;
  IF t.status <> 'closed' OR clock_timestamp() < t.bid_deadline THEN RETURN 'too_early'; END IF;
  SELECT count(*) INTO v_count FROM public.tender_opening_confirmations c
   WHERE c.tenant_id = v_tenant AND c.opening_id = p_opening_id;
  IF v_count < o.quorum_required THEN RETURN 'quorum'; END IF;
  -- Where the client and the consultant are two companies, each side confirms.
  IF EXISTS (
       SELECT 1 FROM public.tender_party e
         JOIN public.tender_party n
           ON n.tenant_id = e.tenant_id AND n.tender_id = e.tender_id AND n.role = 'runner'
        WHERE e.tenant_id = v_tenant AND e.tender_id = p_tender_id AND e.role = 'employer'
          AND e.participant_id <> n.participant_id
     ) AND (
       SELECT count(DISTINCT c.tender_party_role) FROM public.tender_opening_confirmations c
        WHERE c.tenant_id = v_tenant AND c.opening_id = p_opening_id
          AND c.tender_party_role IN ('employer', 'runner')
     ) < 2 THEN RETURN 'quorum'; END IF;
  SELECT count(*) INTO v_count FROM public.bids x
   WHERE x.tenant_id = v_tenant AND x.tender_id = p_tender_id AND x.status = 'submitted';
  IF v_count < t.min_bidders AND o.reason IS NULL THEN RETURN 'blocked'; END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- The envelopes that count: the highest submitted version of each bid that stands submitted.
CREATE FUNCTION public.tender_standing_envelopes(p_tender_id uuid, p_opening_id uuid)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT DISTINCT ON (e.bid_id, e.kind) e.id
    FROM public.bid_envelopes e
    JOIN public.bids x ON x.tenant_id = e.tenant_id AND x.id = e.bid_id
    JOIN public.tender_openings o
      ON o.tenant_id = e.tenant_id AND o.tender_id = e.tender_id AND o.id = p_opening_id
   WHERE e.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND e.tender_id = p_tender_id AND x.status = 'submitted' AND e.state = 'submitted'
     AND (o.envelope_kind = 'single' OR e.kind = 'technical')
   ORDER BY e.bid_id, e.kind, e.version_no DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_opening_refusal(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_standing_envelopes(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tender_opening_refusal(uuid, uuid) TO "pm_seal";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tender_standing_envelopes(uuid, uuid) TO "pm_seal";--> statement-breakpoint
-- The ciphertext leaves the database here and nowhere else on the host side, and only when the
-- opening may happen. One row with a null envelope means it may, and there is nothing to open.
CREATE FUNCTION public.sealed_envelopes_for_opening(p_tender_id uuid, p_opening_id uuid)
  RETURNS TABLE (outcome text, envelope_id uuid, bid_id uuid, kind text, version_no integer,
                 issue_no integer, ciphertext bytea, wrapped_dek bytea, wrapping_key_id text,
                 sha text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_refusal text;
BEGIN
  PERFORM set_config('app.tender_id', p_tender_id::text, true);
  v_refusal := public.tender_opening_refusal(p_tender_id, p_opening_id);
  IF v_refusal IS NOT NULL THEN
    RETURN QUERY SELECT v_refusal, NULL::uuid, NULL::uuid, NULL::text, NULL::integer,
      NULL::integer, NULL::bytea, NULL::bytea, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY
    SELECT 'ready', e.id, e.bid_id, e.kind, e.version_no, e.issue_no, e.ciphertext,
           e.wrapped_dek, e.wrapping_key_id, e.ciphertext_sha256
      FROM (SELECT 1) one
      LEFT JOIN (
        SELECT e0.* FROM public.bid_envelopes e0
          JOIN public.tender_standing_envelopes(p_tender_id, p_opening_id) s(id) ON s.id = e0.id
         WHERE e0.tenant_id = v_tenant
      ) e ON true
      LEFT JOIN public.bids x ON x.tenant_id = v_tenant AND x.id = e.bid_id
     ORDER BY x.serial_no, e.kind;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sealed_envelopes_for_opening(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sealed_envelopes_for_opening(uuid, uuid) TO "pm_app";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.sealed_envelopes_for_opening(uuid, uuid) OWNER TO "pm_seal";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";
--> statement-breakpoint
-- The only writer of opened rows. The application has decrypted; this checks again, under the
-- tender's lock, that it may be done and that what it decrypted is still what stands. It takes the
-- serial number, the company and the time of receipt from the bids, never from the caller.
CREATE FUNCTION public.write_opened_rows(p_tender_id uuid, p_opening_id uuid, p_rows jsonb)
  RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_kind text;
  v_refusal text;
  b record;
  r jsonb;
  v_count integer;
BEGIN
  PERFORM set_config('app.tender_id', p_tender_id::text, true);
  v_refusal := public.tender_opening_refusal(p_tender_id, p_opening_id);
  IF v_refusal IS NOT NULL THEN RETURN v_refusal; END IF;
  SELECT o.envelope_kind INTO v_kind FROM public.tender_openings o
   WHERE o.tenant_id = v_tenant AND o.id = p_opening_id;
  SELECT count(*) INTO v_count FROM public.bids x
   WHERE x.tenant_id = v_tenant AND x.tender_id = p_tender_id AND x.status = 'submitted';

  -- What was decrypted must be, envelope for envelope, what stands now.
  IF EXISTS (
    WITH standing AS (
      SELECT e.id, e.ciphertext_sha256 AS sha
        FROM public.bid_envelopes e
        JOIN public.tender_standing_envelopes(p_tender_id, p_opening_id) s(id) ON s.id = e.id
       WHERE e.tenant_id = v_tenant
    ), given AS (
      SELECT (g->>'id')::uuid AS id, g->>'sha' AS sha
        FROM jsonb_array_elements(p_rows->'envelopes') g
    )
    (SELECT * FROM standing EXCEPT SELECT * FROM given)
    UNION ALL
    (SELECT * FROM given EXCEPT SELECT * FROM standing)
  ) OR (
    SELECT count(DISTINCT x.id) FROM jsonb_array_elements(p_rows->'bids') g
      JOIN public.bids x ON x.id = (g->>'bidId')::uuid
     WHERE x.tenant_id = v_tenant AND x.tender_id = p_tender_id AND x.status = 'submitted'
  ) <> v_count OR jsonb_array_length(p_rows->'bids') <> v_count
  THEN RETURN 'changed'; END IF;

  -- The opening first: the triggers on the opened rows ask for it.
  UPDATE public.tender_openings SET status = 'opened', opened_at = clock_timestamp()
   WHERE tenant_id = v_tenant AND id = p_opening_id;
  UPDATE public.tenders
     SET status = CASE v_kind WHEN 'single' THEN 'opened' ELSE 'technical_opened' END,
         updated_at = clock_timestamp()
   WHERE tenant_id = v_tenant AND id = p_tender_id;

  FOR b IN
    SELECT x.id, x.bidder_org_id, x.serial_no, x.submitted_at, g.value AS given
      FROM jsonb_array_elements(p_rows->'bids') g
      JOIN public.bids x ON x.tenant_id = v_tenant AND x.id = (g.value->>'bidId')::uuid
     ORDER BY x.serial_no
  LOOP
    r := b.given;
    INSERT INTO public.bid_technical_answers (tenant_id, project_id, tender_id, bid_id,
      bidder_org_id, method_statement, key_people, duration_days, pass_fail)
    VALUES (v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, r->>'methodStatement',
      r->>'keyPeople', (r->>'durationDays')::integer, r->'passFail');
    INSERT INTO public.tender_opening_entries (tenant_id, project_id, tender_id, bid_id,
      bidder_org_id, opening_id, serial_no, received_at, bond_status, unpriced_item_count,
      reservation_count)
    VALUES (v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, p_opening_id, b.serial_no,
      b.submitted_at, r->>'bondStatus', (r->>'unpricedItemCount')::integer,
      (r->>'reservationCount')::integer);
    IF v_kind = 'single' THEN
      INSERT INTO public.bid_qualifications (tenant_id, project_id, tender_id, bid_id,
        bidder_org_id, position, body)
      SELECT v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, q.position, q.body
        FROM jsonb_array_elements_text(r->'qualifications') WITH ORDINALITY q(body, position);
      INSERT INTO public.bid_boq_lines (tenant_id, project_id, tender_id, bid_id, bidder_org_id,
        item_id, unit_rate_minor, unpriced_reason)
      SELECT v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, (l->>'itemId')::uuid,
        (l->>'unitRateMinor')::bigint, l->>'unpricedReason'
        FROM jsonb_array_elements(r->'lines') l;
      INSERT INTO public.bid_securities (tenant_id, project_id, tender_id, bid_id, bidder_org_id,
        reference, amount_minor, valid_until)
      SELECT v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, r->'security'->>'reference',
        (r->'security'->>'amountMinor')::bigint, (r->'security'->>'validUntil')::date
       WHERE jsonb_typeof(r->'security') = 'object';
      INSERT INTO public.tender_opening_entries_commercial (tenant_id, project_id, tender_id,
        bid_id, bidder_org_id, opening_id, total_minor)
      VALUES (v_tenant, v_project, p_tender_id, b.id, b.bidder_org_id, p_opening_id,
        (r->>'totalMinor')::bigint);
    END IF;
  END LOOP;

  -- Versions that do not count stay sealed.
  UPDATE public.bid_envelopes SET state = 'opened'
   WHERE tenant_id = v_tenant AND tender_id = p_tender_id
     AND id IN (SELECT (g->>'id')::uuid FROM jsonb_array_elements(p_rows->'envelopes') g);
  UPDATE public.bids SET status = 'opened'
   WHERE tenant_id = v_tenant AND tender_id = p_tender_id AND status = 'submitted';
  -- The bidders' hidden audit rows become readable (docs/design/audit-private-rows.md).
  INSERT INTO public.audit_release (tenant_id, release_key)
  VALUES (v_tenant, p_tender_id) ON CONFLICT DO NOTHING;
  RETURN 'opened';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.write_opened_rows(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.write_opened_rows(uuid, uuid, jsonb) TO "pm_app";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.write_opened_rows(uuid, uuid, jsonb) OWNER TO "pm_seal";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";--> statement-breakpoint
-- The four functions of the bidder's side, as they were but for the statuses: an opening must not
-- cut an invited company off from its tender, and a late write is still told the deadline passed.
CREATE OR REPLACE FUNCTION public.tender_open_to_bidders(p_tender_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenders t
     WHERE t.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND t.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND t.id = p_tender_id AND t.status IN ('issued', 'closed', 'technical_opened', 'opened') AND t.kind <> 'subcontract');
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.bidder_invitations()
  RETURNS TABLE (invitation_id uuid, tender_id uuid, project_id uuid, ref text, title_en text,
                 title_ar text, bid_deadline timestamptz, status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, t.id, t.project_id, t.ref, t.title_en, t.title_ar, t.bid_deadline, i.status
    FROM public.tender_invitations i
    JOIN public.tenders t ON t.tenant_id = i.tenant_id AND t.id = i.tender_id
   WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND i.bidder_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
     AND i.status IN ('invited', 'acknowledged')
     AND t.status IN ('issued', 'closed', 'technical_opened', 'opened') AND t.kind <> 'subcontract'
   ORDER BY t.bid_deadline, t.id
   LIMIT 200;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.seal_bid(
  p_action text, p_bid_id uuid, p_version_no integer, p_issue_no integer,
  p_technical bytea, p_technical_dek bytea, p_commercial bytea, p_commercial_dek bytea,
  p_wrapping_key_id text)
  RETURNS TABLE (outcome text, bid_id uuid, bid_status text, ref text,
                 receipt text, submitted_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_tender uuid := nullif(current_setting('app.tender_id', true), '')::uuid;
  v_org uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  t record;
  mine record;
  v_invitation text;
  v_issue integer;
  v_version integer;
  v_state text := CASE p_action WHEN 'submit' THEN 'submitted' ELSE 'draft' END;
  v_technical_sha text := encode(sha256(p_technical), 'hex');
  v_commercial_sha text := encode(sha256(p_commercial), 'hex');
BEGIN
  IF p_action NOT IN ('save_draft', 'submit') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  SELECT t0.project_id, t0.ref, t0.status, t0.kind, t0.bid_deadline INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.id = v_tender
     FOR UPDATE;
  IF NOT FOUND OR t.kind = 'subcontract' OR t.status NOT IN ('issued', 'closed', 'technical_opened', 'opened') THEN RETURN; END IF;
  SELECT i.status INTO v_invitation FROM public.tender_invitations i
   WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender AND i.bidder_org_id = v_org;
  IF NOT FOUND OR v_invitation NOT IN ('invited', 'acknowledged') THEN RETURN; END IF;
  -- Closed stays late, whatever the clock says now: a clock put right must not reopen bidding.
  IF t.status <> 'issued' OR clock_timestamp() >= t.bid_deadline THEN
    RETURN QUERY SELECT 'late', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_action = 'submit' AND v_invitation <> 'acknowledged' THEN
    RETURN QUERY SELECT 'not_eligible', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT b.id, b.status INTO mine FROM public.bids b
   WHERE b.tenant_id = v_tenant AND b.tender_id = v_tender AND b.bidder_org_id = v_org;
  SELECT coalesce(max(i.issue_no), 0) INTO v_issue FROM public.tender_issues i
   WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender;
  SELECT coalesce(max(e.version_no), 0) INTO v_version FROM public.bid_envelopes e
   WHERE e.tenant_id = v_tenant AND e.bid_id = mine.id;
  IF (mine.id IS NOT NULL AND mine.id <> p_bid_id)
     OR p_version_no <> v_version + 1 OR p_issue_no <> v_issue THEN
    RETURN QUERY SELECT 'stale', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF mine.id IS NULL THEN
    INSERT INTO public.bids (id, tenant_id, project_id, tender_id, bidder_org_id)
    VALUES (p_bid_id, v_tenant, t.project_id, v_tender, v_org);
  END IF;
  INSERT INTO public.bid_envelopes (tenant_id, project_id, tender_id, bid_id, bidder_org_id, kind,
    version_no, issue_no, ciphertext, wrapped_dek, wrapping_key_id, ciphertext_sha256, size_bytes, state)
  VALUES
    (v_tenant, t.project_id, v_tender, p_bid_id, v_org, 'technical', p_version_no, p_issue_no,
     p_technical, p_technical_dek, p_wrapping_key_id, v_technical_sha, octet_length(p_technical), v_state),
    (v_tenant, t.project_id, v_tender, p_bid_id, v_org, 'commercial', p_version_no, p_issue_no,
     p_commercial, p_commercial_dek, p_wrapping_key_id, v_commercial_sha, octet_length(p_commercial), v_state);

  IF p_action = 'submit' THEN
    -- The serial is the order of receipt, given once; the lock makes it free of gaps. The bidder
    -- never reads it: it would say how many companies submitted before. Its reference is random.
    UPDATE public.bids b
       SET status = 'submitted',
           serial_no = coalesce(b.serial_no, next.n),
           ref = coalesce(b.ref, 'BID-' || t.ref || '-' || upper(left(gen_random_uuid()::text, 8))),
           submitted_at = clock_timestamp(),
           withdrawn_at = NULL,
           -- In kind order: commercial, technical.
           envelope_receipt_sha256 =
             encode(sha256(convert_to(v_commercial_sha || v_technical_sha, 'UTF8')), 'hex')
      FROM (SELECT coalesce(max(o.serial_no), 0) + 1 AS n FROM public.bids o
             WHERE o.tenant_id = v_tenant AND o.tender_id = v_tender) next
     WHERE b.tenant_id = v_tenant AND b.id = p_bid_id;
  END IF;

  RETURN QUERY
    SELECT 'sealed', b.id, b.status, b.ref, b.envelope_receipt_sha256, b.submitted_at
      FROM public.bids b WHERE b.tenant_id = v_tenant AND b.id = p_bid_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.withdraw_bid()
  RETURNS TABLE (outcome text, bid_id uuid, ref text, withdrawn_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_tender uuid := nullif(current_setting('app.tender_id', true), '')::uuid;
  v_org uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  t record;
  mine record;
BEGIN
  SELECT t0.status, t0.kind, t0.bid_deadline INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.id = v_tender
     FOR UPDATE;
  IF NOT FOUND OR t.kind = 'subcontract' OR t.status NOT IN ('issued', 'closed', 'technical_opened', 'opened') THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tender_invitations i
                  WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender AND i.bidder_org_id = v_org
                    AND i.status IN ('invited', 'acknowledged')) THEN RETURN; END IF;
  -- Closed stays late, whatever the clock says now: a clock put right must not reopen bidding.
  IF t.status <> 'issued' OR clock_timestamp() >= t.bid_deadline THEN
    RETURN QUERY SELECT 'late', NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  SELECT b.id, b.status INTO mine FROM public.bids b
   WHERE b.tenant_id = v_tenant AND b.tender_id = v_tender AND b.bidder_org_id = v_org;
  IF mine.id IS NULL OR mine.status <> 'submitted' THEN
    RETURN QUERY SELECT 'not_submitted', NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  UPDATE public.bid_envelopes e SET state = 'withdrawn'
   WHERE e.tenant_id = v_tenant AND e.bid_id = mine.id AND e.state = 'submitted';
  UPDATE public.bids b
     SET status = 'withdrawn', withdrawn_at = clock_timestamp(), envelope_receipt_sha256 = NULL
   WHERE b.tenant_id = v_tenant AND b.id = mine.id;
  RETURN QUERY
    SELECT 'withdrawn', b.id, b.ref, b.withdrawn_at
      FROM public.bids b WHERE b.tenant_id = v_tenant AND b.id = mine.id;
END
$$;
