-- M14-2a (tender slice T-2): what a draft tender asks of its bidders (docs/design/tender.md 4.4).
-- Additive: settings on "tenders" with defaults, and two new tables (class TND) for the criteria and
-- the quantities-only bill. Rollback: revert the code and leave them, or drop them while they hold
-- nothing that must be kept.
CREATE TABLE "tender_boq_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"issue_no" integer DEFAULT 0 NOT NULL,
	"item_no" text NOT NULL,
	"section" text,
	"description_en" text,
	"description_ar" text,
	"uom" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"is_provisional" boolean DEFAULT false NOT NULL,
	"is_alternative" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tender_boq_items_item_uq" UNIQUE("tenant_id","tender_id","issue_no","item_no"),
	CONSTRAINT "tender_boq_items_position_uq" UNIQUE("tenant_id","tender_id","issue_no","position"),
	CONSTRAINT "tender_boq_items_issue_no_valid" CHECK ("tender_boq_items"."issue_no" >= 0),
	CONSTRAINT "tender_boq_items_description_present" CHECK (num_nonnulls("tender_boq_items"."description_en", "tender_boq_items"."description_ar") > 0),
	CONSTRAINT "tender_boq_items_item_no_length" CHECK (char_length("tender_boq_items"."item_no") between 1 and 30),
	CONSTRAINT "tender_boq_items_section_length" CHECK (char_length("tender_boq_items"."section") between 1 and 120),
	CONSTRAINT "tender_boq_items_description_en_length" CHECK (char_length("tender_boq_items"."description_en") between 1 and 1000),
	CONSTRAINT "tender_boq_items_description_ar_length" CHECK (char_length("tender_boq_items"."description_ar") between 1 and 1000),
	CONSTRAINT "tender_boq_items_uom_length" CHECK (char_length("tender_boq_items"."uom") between 1 and 20),
	CONSTRAINT "tender_boq_items_quantity_positive" CHECK ("tender_boq_items"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "tender_boq_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_boq_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tender_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"label_en" text,
	"label_ar" text,
	"max_score" integer NOT NULL,
	"weight_pct" integer NOT NULL,
	"is_pass_fail" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tender_criteria_position_uq" UNIQUE("tenant_id","tender_id","position"),
	CONSTRAINT "tender_criteria_kind_valid" CHECK ("tender_criteria"."kind" in ('technical', 'commercial')),
	CONSTRAINT "tender_criteria_label_present" CHECK (num_nonnulls("tender_criteria"."label_en", "tender_criteria"."label_ar") > 0),
	CONSTRAINT "tender_criteria_label_en_length" CHECK (char_length("tender_criteria"."label_en") between 1 and 200),
	CONSTRAINT "tender_criteria_label_ar_length" CHECK (char_length("tender_criteria"."label_ar") between 1 and 200),
	CONSTRAINT "tender_criteria_max_score_range" CHECK ("tender_criteria"."max_score" between 1 and 1000),
	CONSTRAINT "tender_criteria_weight_range" CHECK ("tender_criteria"."weight_pct" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "tender_criteria" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_criteria" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "envelope_mode" text DEFAULT 'single' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "evaluation_method" text DEFAULT 'lowest_compliant' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "weight_technical_pct" integer;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "weight_commercial_pct" integer;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "clarification_deadline" timestamp (3) with time zone;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "bid_deadline" timestamp (3) with time zone;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "bid_validity_days" integer;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "bid_security_required" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "bid_security_pct" numeric(5, 2);
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "bid_security_validity_days" integer;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "min_bidders" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "acknowledgement_required" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "contract_form" text;
--> statement-breakpoint
ALTER TABLE "tender_boq_items" ADD CONSTRAINT "tender_boq_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_boq_items" ADD CONSTRAINT "tender_boq_items_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_criteria" ADD CONSTRAINT "tender_criteria_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_criteria" ADD CONSTRAINT "tender_criteria_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_envelope_mode_valid" CHECK ("tenders"."envelope_mode" in ('single', 'two_envelope'));
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_evaluation_method_valid" CHECK ("tenders"."evaluation_method" in ('lowest_compliant', 'weighted'));
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_contract_form_valid" CHECK ("tenders"."contract_form" in ('fidic_red', 'fidic_yellow', 'fidic_silver_epc', 'bespoke'));
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_weights_together" CHECK (("tenders"."weight_technical_pct" is null) = ("tenders"."weight_commercial_pct" is null));
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_weights_sum" CHECK ("tenders"."weight_technical_pct" + "tenders"."weight_commercial_pct" = 100 and least("tenders"."weight_technical_pct", "tenders"."weight_commercial_pct") >= 0);
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_deadlines_in_order" CHECK ("tenders"."clarification_deadline" <= "tenders"."bid_deadline");
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_bid_validity_positive" CHECK ("tenders"."bid_validity_days" > 0);
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_bid_security_pct_range" CHECK ("tenders"."bid_security_pct" between 0.01 and 100);
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_bid_security_days_positive" CHECK ("tenders"."bid_security_validity_days" > 0);
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_min_bidders_positive" CHECK ("tenders"."min_bidders" >= 1);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_boq_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_boq_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_boq_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_boq_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_boq_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_boq_items" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_boq_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_boq_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_boq_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_boq_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_boq_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_criteria" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_criteria"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_criteria"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_criteria"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_criteria"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_criteria" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_criteria"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_criteria" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_criteria"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_criteria" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_criteria"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
-- A draft's criteria and bill are replaced as a set: rows are written and removed, never changed.
GRANT SELECT, INSERT, DELETE ON "tender_criteria" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "tender_boq_items" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("envelope_mode", "evaluation_method", "weight_technical_pct", "weight_commercial_pct", "clarification_deadline", "bid_deadline", "bid_validity_days", "bid_security_required", "bid_security_pct", "bid_security_validity_days", "min_bidders", "acknowledgement_required", "contract_form") ON "tenders" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "tender_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"invited_by" uuid NOT NULL,
	"invited_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tender_invitations_bidder_uq" UNIQUE("tenant_id","tender_id","bidder_org_id"),
	CONSTRAINT "tender_invitations_status_valid" CHECK ("tender_invitations"."status" in ('invited', 'acknowledged', 'declined', 'lapsed', 'withdrawn_by_runner'))
);
--> statement-breakpoint
ALTER TABLE "tender_invitations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_invitations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_invitations" ADD CONSTRAINT "tender_invitations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_invitations" ADD CONSTRAINT "tender_invitations_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_invitations" ADD CONSTRAINT "tender_invitations_bidder_fk" FOREIGN KEY ("tenant_id","bidder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_invitations" ADD CONSTRAINT "tender_invitations_invited_by_fk" FOREIGN KEY ("tenant_id","invited_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_invitations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_invitations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_invitations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_invitations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_invitations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_invitations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_invitations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
-- A draft's invitations are added and removed; who may answer one comes with the bidder's sign-in.
GRANT SELECT, INSERT, DELETE ON "tender_invitations" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "tender_draft_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"drawing_revision_id" uuid NOT NULL,
	CONSTRAINT "tender_draft_items_revision_uq" UNIQUE("tenant_id","tender_id","drawing_revision_id"),
	CONSTRAINT "tender_draft_items_position_uq" UNIQUE("tenant_id","tender_id","position")
);
--> statement-breakpoint
ALTER TABLE "tender_draft_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_draft_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tender_issue_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"issue_id" uuid NOT NULL,
	"drawing_revision_id" uuid NOT NULL,
	"file_sha256" text,
	CONSTRAINT "tender_issue_items_revision_uq" UNIQUE("tenant_id","issue_id","drawing_revision_id")
);
--> statement-breakpoint
ALTER TABLE "tender_issue_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_issue_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tender_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"issue_no" integer NOT NULL,
	"baseline_set_ids" uuid[] DEFAULT '{}' NOT NULL,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tender_issues_no_uq" UNIQUE("tenant_id","tender_id","issue_no"),
	CONSTRAINT "tender_issues_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "tender_issues_issue_no_valid" CHECK ("tender_issues"."issue_no" >= 0)
);
--> statement-breakpoint
ALTER TABLE "tender_issues" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tender_issues" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenders" DROP CONSTRAINT "tenders_status_valid";
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "ref" text;
--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "issued_at" timestamp (3) with time zone;
--> statement-breakpoint
ALTER TABLE "tender_draft_items" ADD CONSTRAINT "tender_draft_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_draft_items" ADD CONSTRAINT "tender_draft_items_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_draft_items" ADD CONSTRAINT "tender_draft_items_revision_fk" FOREIGN KEY ("tenant_id","project_id","drawing_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issue_items" ADD CONSTRAINT "tender_issue_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issue_items" ADD CONSTRAINT "tender_issue_items_issue_fk" FOREIGN KEY ("tenant_id","project_id","issue_id") REFERENCES "public"."tender_issues"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issue_items" ADD CONSTRAINT "tender_issue_items_revision_fk" FOREIGN KEY ("tenant_id","project_id","drawing_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issues" ADD CONSTRAINT "tender_issues_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issues" ADD CONSTRAINT "tender_issues_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tender_issues" ADD CONSTRAINT "tender_issues_issued_by_fk" FOREIGN KEY ("tenant_id","issued_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "tenders_ref_uq" ON "tenders" USING btree ("tenant_id","project_id","ref");
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_issued_at_by_status" CHECK (("tenders"."status" = 'draft') = ("tenders"."issued_at" is null));
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_status_valid" CHECK ("tenders"."status" in ('draft', 'issued'));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_draft_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_draft_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_draft_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_draft_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_draft_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_draft_items" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_draft_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_draft_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_draft_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_draft_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_draft_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_issue_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_issue_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issue_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_issue_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issue_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_issue_items" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_issue_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_issue_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_issue_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_issue_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_issue_items"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_issues" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issues"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issues"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_issues" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tender_issues"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "tender_issues" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("tender_issues"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "tender_issues" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("tender_issues"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "tender_draft_items" TO "pm_app";
--> statement-breakpoint
-- What was issued is a record: rows are added, never changed or removed.
GRANT SELECT, INSERT ON "tender_issues" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "tender_issue_items" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "ref", "issued_at") ON "tenders" TO "pm_app";
--> statement-breakpoint
-- An issued package no longer changes, whoever asks. The service answers before this does.
-- Addenda (slice T-3) write later issues beside the first and widen this then.
CREATE FUNCTION public.tender_draft_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tender uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tender_id ELSE NEW.tender_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM public.tenders t WHERE t.id = v_tender AND t.status <> 'draft') THEN
    RAISE EXCEPTION 'the package of an issued tender does not change'
      USING ERRCODE = '23514', HINT = 'TENDER_NOT_DRAFT';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.tender_issue_immutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'an issue of a tender does not change' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
CREATE FUNCTION public.tenders_issued_frozen() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_moving text[] := ARRAY['updated_at', 'updated_by', 'row_version'];
BEGIN
  IF OLD.status <> 'draft' AND to_jsonb(NEW) - v_moving IS DISTINCT FROM to_jsonb(OLD) - v_moving THEN
    RAISE EXCEPTION 'an issued tender does not change'
      USING ERRCODE = '23514', HINT = 'TENDER_NOT_DRAFT';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "tender_criteria_draft_only" BEFORE INSERT OR DELETE ON "tender_criteria"
  FOR EACH ROW EXECUTE FUNCTION public.tender_draft_only();
--> statement-breakpoint
CREATE TRIGGER "tender_boq_items_draft_only" BEFORE INSERT OR DELETE ON "tender_boq_items"
  FOR EACH ROW EXECUTE FUNCTION public.tender_draft_only();
--> statement-breakpoint
CREATE TRIGGER "tender_draft_items_draft_only" BEFORE INSERT OR DELETE ON "tender_draft_items"
  FOR EACH ROW EXECUTE FUNCTION public.tender_draft_only();
--> statement-breakpoint
CREATE TRIGGER "tender_invitations_draft_only" BEFORE INSERT OR DELETE ON "tender_invitations"
  FOR EACH ROW EXECUTE FUNCTION public.tender_draft_only();
--> statement-breakpoint
CREATE TRIGGER "tender_issues_immutable" BEFORE UPDATE OR DELETE ON "tender_issues"
  FOR EACH ROW EXECUTE FUNCTION public.tender_issue_immutable();
--> statement-breakpoint
CREATE TRIGGER "tender_issue_items_immutable" BEFORE UPDATE OR DELETE ON "tender_issue_items"
  FOR EACH ROW EXECUTE FUNCTION public.tender_issue_immutable();
--> statement-breakpoint
CREATE TRIGGER "tenders_issued_frozen" BEFORE UPDATE ON "tenders"
  FOR EACH ROW EXECUTE FUNCTION public.tenders_issued_frozen();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_draft_only() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_issue_immutable() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenders_issued_frozen() FROM PUBLIC;
