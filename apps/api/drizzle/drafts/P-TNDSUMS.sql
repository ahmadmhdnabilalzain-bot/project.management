-- The adjustments that make opened bids compare like with like (design tender.md 4.8). Needs
-- P-TNDROWS (its opened-only trigger). Restore: drop the table.
CREATE TABLE "bid_normalisations" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"item_id" uuid,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) DEFAULT 'AED' NOT NULL,
	"note" text NOT NULL,
	"entered_by_participant_id" uuid NOT NULL,
	"entered_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_normalisations_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "bid_normalisations_kind_valid" CHECK ("bid_normalisations"."kind" in ('arithmetic_correction', 'omission_added', 'exclusion_priced', 'qualification_priced', 'provisional_sum_adjusted', 'alternative_excluded', 'programme_adjustment', 'other')),
	CONSTRAINT "bid_normalisations_amount_not_zero" CHECK ("bid_normalisations"."amount_minor" <> 0),
	CONSTRAINT "bid_normalisations_note_not_blank" CHECK (btrim("bid_normalisations"."note") <> '')
);--> statement-breakpoint
ALTER TABLE "bid_normalisations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_normalisations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_normalisations" ADD CONSTRAINT "bid_normalisations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_normalisations" ADD CONSTRAINT "bid_normalisations_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_normalisations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_normalisations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_normalisations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_normalisations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_normalisations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_normalisations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_normalisations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_normalisations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_normalisations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_normalisations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_normalisations"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_price_side" ON "bid_normalisations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from tender_party tp where tp.tender_id = "bid_normalisations"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator'));--> statement-breakpoint
CREATE POLICY "tender_price_side_insert" ON "bid_normalisations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from tender_party tp where tp.tender_id = "bid_normalisations"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator') and "bid_normalisations"."entered_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "bid_normalisations" FROM PUBLIC;--> statement-breakpoint
-- Rows are added, never changed or removed.
GRANT SELECT, INSERT ON "bid_normalisations" TO "pm_app";--> statement-breakpoint
CREATE TRIGGER "bid_normalisations_opened_only" BEFORE INSERT ON "bid_normalisations"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('commercial');
