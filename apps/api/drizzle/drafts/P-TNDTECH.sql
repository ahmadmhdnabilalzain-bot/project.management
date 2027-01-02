-- The price check before evaluators see a bid (design tender.md 4.5). Needs P-TNDROWS. Restore:
-- drop the table and the copying function.
CREATE TABLE "bid_technical_releases" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"price_found" boolean NOT NULL,
	"method_statement" text,
	"key_people" text,
	"duration_days" integer,
	"pass_fail" jsonb,
	"released_by_participant_id" uuid NOT NULL,
	"released_by_user_id" uuid NOT NULL,
	"released_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_technical_releases_pk" PRIMARY KEY("tenant_id","bid_id")
);--> statement-breakpoint
ALTER TABLE "bid_technical_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_technical_releases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid_technical_releases" ADD CONSTRAINT "bid_technical_releases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_technical_releases" ADD CONSTRAINT "bid_technical_releases_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_technical_releases" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_technical_releases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_technical_releases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_technical_releases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_technical_releases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_technical_releases" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_technical_releases"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_technical_releases" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_technical_releases"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_technical_releases" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_technical_releases"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_price_side_insert" ON "bid_technical_releases" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from tender_party tp where tp.tender_id = "bid_technical_releases"."tender_id" and tp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and tp.role <> 'evaluator') and "bid_technical_releases"."released_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "bid_technical_releases" FROM PUBLIC;--> statement-breakpoint
-- One decision per bid, and it stands.
GRANT SELECT, INSERT ON "bid_technical_releases" TO "pm_app";--> statement-breakpoint
CREATE TRIGGER "bid_technical_releases_opened_only" BEFORE INSERT ON "bid_technical_releases"
  FOR EACH ROW EXECUTE FUNCTION public.tender_opened_rows_only('technical');--> statement-breakpoint
-- The copy is the database's, whatever the insert says: the bid's answers when the check is clean,
-- nothing when a price was found. Runs as the caller, who is on the price side and reads them.
CREATE FUNCTION public.tender_release_copies_answers() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  NEW.method_statement := NULL;
  NEW.key_people := NULL;
  NEW.duration_days := NULL;
  NEW.pass_fail := NULL;
  IF NOT NEW.price_found THEN
    SELECT a.method_statement, a.key_people, a.duration_days, a.pass_fail
      INTO NEW.method_statement, NEW.key_people, NEW.duration_days, NEW.pass_fail
      FROM public.bid_technical_answers a
     WHERE a.tenant_id = NEW.tenant_id AND a.bid_id = NEW.bid_id;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_release_copies_answers() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "bid_technical_releases_copy" BEFORE INSERT ON "bid_technical_releases"
  FOR EACH ROW EXECUTE FUNCTION public.tender_release_copies_answers();
