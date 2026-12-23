-- M14-1b (tender slice S-1): the header of a main contractor's own subcontract tender and who is on
-- it (docs/design/tender.md 4.2 and 4.4, class TND; RULINGS §18). Additive: two new tables. Needs the
-- NOLOGIN role pm_tender_party. Rollback: revert the code and leave the tables, or drop both while
-- they hold nothing that must be kept.
CREATE TABLE "tenders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"parent_contract_id" uuid NOT NULL,
	"title_en" text,
	"title_ar" text,
	"scope_label" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "tenders_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "tenders_kind_valid" CHECK ("tenders"."kind" in ('subcontract')),
	CONSTRAINT "tenders_status_valid" CHECK ("tenders"."status" in ('draft')),
	CONSTRAINT "tenders_title_present" CHECK (num_nonnulls("tenders"."title_en", "tenders"."title_ar") > 0),
	CONSTRAINT "tenders_title_en_length" CHECK (char_length("tenders"."title_en") between 1 and 200),
	CONSTRAINT "tenders_title_ar_length" CHECK (char_length("tenders"."title_ar") between 1 and 200),
	CONSTRAINT "tenders_scope_label_length" CHECK (char_length("tenders"."scope_label") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "tender_party" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "tender_party_pk" PRIMARY KEY("tenant_id","tender_id","participant_id","role"),
	CONSTRAINT "tender_party_role_valid" CHECK ("tender_party"."role" in ('employer', 'runner', 'pmc', 'pqs', 'evaluator'))
);
--> statement-breakpoint
ALTER TABLE "tenders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_party" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_party" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_parent_contract_fk" FOREIGN KEY ("tenant_id","project_id","parent_contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_party" ADD CONSTRAINT "tender_party_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_party" ADD CONSTRAINT "tender_party_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_party" ADD CONSTRAINT "tender_party_participant_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- A list starts from the caller's memberships. There is deliberately no index in list order on
-- "tenders": it would invite a scan that asks about every other company's tender on the way.
CREATE INDEX "tender_party_participant_idx" ON "tender_party" USING btree ("tenant_id","participant_id","tender_id");--> statement-breakpoint

-- Membership, asked by the policies. SECURITY DEFINER so that the policy of tender_party does not
-- ask itself. No tenant or participant argument: both come from the transaction.
CREATE FUNCTION public.is_tender_member(p_tender_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tender_party t
     WHERE t.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND t.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND t.tender_id = p_tender_id
       AND t.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid);
$$;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tenders" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tenders" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("tenders"."id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tender_membership_write" ON "tenders" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (is_tender_member("tenders"."id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (is_tender_member("tenders"."id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tender_party" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tender_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tender_membership" ON "tender_party" AS RESTRICTIVE FOR ALL TO "pm_app" USING (is_tender_member("tender_party"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (is_tender_member("tender_party"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "definer_scope" ON "tender_party" AS PERMISSIVE FOR ALL TO "pm_tender_party" USING ("tender_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tender_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint

-- Who may create one: an active main contractor with a login, for itself, under a main contract on
-- which it is the contractor. Runs as the caller, so row security applies to what it reads.
CREATE FUNCTION public.tenders_check_runner() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
BEGIN
  IF v_caller IS NULL OR nullif(current_setting('app.tenant_id', true), '')::uuid IS NULL
     OR nullif(current_setting('app.project_id', true), '')::uuid IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required to create a tender'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  PERFORM 1 FROM public.participants pt
   WHERE pt.tenant_id = NEW.tenant_id AND pt.project_id = NEW.project_id AND pt.id = v_caller
     AND pt.party_type = 'main_contractor' AND pt.status = 'active' AND pt.access_mode = 'user'
     AND pt.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only an active main contractor runs a subcontract tender'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  PERFORM 1 FROM public.contract c
    JOIN public.contract_party cp
      ON cp.tenant_id = c.tenant_id AND cp.contract_id = c.id AND cp.role = 'contractor'
   WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id
     AND c.id = NEW.parent_contract_id AND c.kind = 'main' AND cp.participant_id = v_caller;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the parent must be a main contract on which the caller is the contractor'
      USING ERRCODE = '23514', HINT = 'TENDER_PARENT_INVALID';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "tenders_check_runner" BEFORE INSERT ON "tenders"
  FOR EACH ROW EXECUTE FUNCTION public.tenders_check_runner();--> statement-breakpoint

-- The only writer of tender_party in this slice: the creator is employer and running company.
CREATE FUNCTION public.tenders_add_parties() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
BEGIN
  INSERT INTO public.tender_party (tenant_id, project_id, tender_id, participant_id, role)
  VALUES (NEW.tenant_id, NEW.project_id, NEW.id, v_caller, 'employer'),
         (NEW.tenant_id, NEW.project_id, NEW.id, v_caller, 'runner');
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "tenders_add_parties" AFTER INSERT ON "tenders"
  FOR EACH ROW EXECUTE FUNCTION public.tenders_add_parties();--> statement-breakpoint
CREATE TRIGGER "tenders_bump_row_version" BEFORE UPDATE ON "tenders"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint

-- A header's kind, parent contract and creator never change, and nothing is deleted.
GRANT SELECT, INSERT ON "tenders" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("title_en", "title_ar", "scope_label", "updated_by", "updated_at", "row_version") ON "tenders" TO "pm_app";--> statement-breakpoint
GRANT SELECT ON "tender_party" TO "pm_app";--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_tender_party";--> statement-breakpoint
GRANT SELECT, INSERT ON "tender_party" TO "pm_tender_party";--> statement-breakpoint
REVOKE ALL ON FUNCTION public.is_tender_member(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenders_check_runner() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenders_add_parties() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.is_tender_member(uuid) TO "pm_app";--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_tender_party";--> statement-breakpoint
ALTER FUNCTION public.is_tender_member(uuid) OWNER TO "pm_tender_party";--> statement-breakpoint
ALTER FUNCTION public.tenders_add_parties() OWNER TO "pm_tender_party";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_tender_party";
