-- Needs the tables of P-BOQ1, which is numbered first: this slice is stacked on it.
ALTER TABLE "boq_bill" ADD CONSTRAINT "boq_bill_contract_uq" UNIQUE("tenant_id","project_id","id","contract_id");
--> statement-breakpoint
ALTER TABLE "boq_item" ADD CONSTRAINT "boq_item_revision_uq" UNIQUE("tenant_id","project_id","bill_id","revision_id","id");
--> statement-breakpoint
ALTER TABLE "boq_revision" DROP CONSTRAINT "boq_revision_status_valid";
--> statement-breakpoint
ALTER TABLE "boq_revision" ADD CONSTRAINT "boq_revision_status_valid" CHECK ("boq_revision"."status" in ('draft', 'submitted', 'returned', 'approved', 'superseded'));
--> statement-breakpoint
CREATE TABLE "boq_agreed_price" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"rate_minor" bigint,
	"lump_sum_minor" bigint,
	CONSTRAINT "boq_agreed_price_one_column" CHECK (num_nonnulls("boq_agreed_price"."rate_minor", "boq_agreed_price"."lump_sum_minor") = 1),
	CONSTRAINT "boq_agreed_price_range" CHECK (coalesce("boq_agreed_price"."rate_minor", "boq_agreed_price"."lump_sum_minor") between 0 and 9000000000000000),
	CONSTRAINT "boq_agreed_price_currency" CHECK ("boq_agreed_price"."currency" = 'AED')
);
--> statement-breakpoint
CREATE TABLE "boq_review_comment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"lineage_id" uuid,
	"body" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "boq_review_comment_status_valid" CHECK ("boq_review_comment"."status" in ('open', 'answered', 'closed')),
	CONSTRAINT "boq_review_comment_text" CHECK (length("boq_review_comment"."body") between 1 and 2000 and length("boq_review_comment"."answer") between 1 and 2000),
	CONSTRAINT "boq_review_comment_answered" CHECK ("boq_review_comment"."status" = 'open' or ("boq_review_comment"."answer" is not null and "boq_review_comment"."answered_by" is not null and "boq_review_comment"."answered_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "boq_review_price_comment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"lineage_id" uuid,
	"body" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"contract_id" uuid NOT NULL,
	CONSTRAINT "boq_review_price_comment_status_valid" CHECK ("boq_review_price_comment"."status" in ('open', 'answered', 'closed')),
	CONSTRAINT "boq_review_price_comment_text" CHECK (length("boq_review_price_comment"."body") between 1 and 2000 and length("boq_review_price_comment"."answer") between 1 and 2000),
	CONSTRAINT "boq_review_price_comment_answered" CHECK ("boq_review_price_comment"."status" = 'open' or ("boq_review_price_comment"."answer" is not null and "boq_review_price_comment"."answered_by" is not null and "boq_review_price_comment"."answered_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "boq_agreed_price" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_review_comment" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_review_price_comment" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_agreed_price" ADD CONSTRAINT "boq_agreed_price_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_agreed_price" ADD CONSTRAINT "boq_agreed_price_item_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id","item_id") REFERENCES "public"."boq_item"("tenant_id","project_id","bill_id","revision_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_agreed_price" ADD CONSTRAINT "boq_agreed_price_revision_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id") REFERENCES "public"."boq_revision"("tenant_id","project_id","bill_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_agreed_price" ADD CONSTRAINT "boq_agreed_price_contract_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","contract_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","contract_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_comment" ADD CONSTRAINT "boq_review_comment_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_comment" ADD CONSTRAINT "boq_review_comment_revision_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id") REFERENCES "public"."boq_revision"("tenant_id","project_id","bill_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_price_comment" ADD CONSTRAINT "boq_review_price_comment_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_price_comment" ADD CONSTRAINT "boq_review_price_comment_revision_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id") REFERENCES "public"."boq_revision"("tenant_id","project_id","bill_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_price_comment" ADD CONSTRAINT "boq_review_price_comment_contract_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","contract_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","contract_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_review_comment" ADD CONSTRAINT "boq_review_comment_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "boq_agreed_price_revision_idx" ON "boq_agreed_price" USING btree ("tenant_id","project_id","revision_id");
--> statement-breakpoint
CREATE INDEX "boq_review_comment_bill_idx" ON "boq_review_comment" USING btree ("tenant_id","project_id","bill_id");
--> statement-breakpoint
CREATE INDEX "boq_review_price_comment_bill_idx" ON "boq_review_price_comment" USING btree ("tenant_id","project_id","bill_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "boq_revision_one_draft_uq" ON "boq_revision" USING btree ("tenant_id","bill_id") WHERE "boq_revision"."status" = 'draft';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_agreed_price" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_agreed_price"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_agreed_price"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_agreed_price"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_agreed_price"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "boq_agreed_price" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "boq_agreed_price"."tenant_id" and c.contract_id = "boq_agreed_price"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "boq_agreed_price"."tenant_id" and c.contract_id = "boq_agreed_price"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "boq_agreed_price" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "boq_agreed_price"."tenant_id" and c.contract_id = "boq_agreed_price"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "boq_agreed_price"."tenant_id" and c.contract_id = "boq_agreed_price"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "boq_agreed_price_own_bill" ON "boq_agreed_price" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from boq_bill b where b.tenant_id = boq_agreed_price.tenant_id and b.id = boq_agreed_price.bill_id and b.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_review_comment" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_review_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_review_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_review_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_review_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "boq_review_comment" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("boq_review_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_review_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_review_comment"."tenant_id"
        and "record_party_grant"."project_id" = "boq_review_comment"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_review_comment"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("boq_review_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_review_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_review_comment"."tenant_id"
        and "record_party_grant"."project_id" = "boq_review_comment"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_review_comment"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "boq_review_comment" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "boq_review_comment" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "boq_review_comment" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_review_price_comment" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_review_price_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_review_price_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_review_price_comment"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_review_price_comment"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "boq_review_price_comment" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "boq_review_price_comment"."tenant_id" and c.contract_id = "boq_review_price_comment"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "boq_review_price_comment"."tenant_id" and c.contract_id = "boq_review_price_comment"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "boq_review_price_comment" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "boq_review_price_comment"."tenant_id" and c.contract_id = "boq_review_price_comment"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "boq_review_price_comment"."tenant_id" and c.contract_id = "boq_review_price_comment"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
-- What was sent for review stays as it was sent: only a draft takes or loses items and sections.
CREATE FUNCTION "boq_draft_only"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  part record;
BEGIN
  IF TG_OP = 'DELETE' THEN part := OLD; ELSE part := NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.bill_id, NEW.revision_id) IS DISTINCT FROM (OLD.tenant_id, OLD.bill_id, OLD.revision_id) THEN
    RAISE EXCEPTION 'an item or section stays in its revision' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT status FROM boq_revision WHERE tenant_id = part.tenant_id AND id = part.revision_id FOR SHARE) IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'only a draft revision of a bill changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN part;
END $$;--> statement-breakpoint
CREATE TRIGGER "boq_item_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "boq_item"
FOR EACH ROW EXECUTE FUNCTION "boq_draft_only"();--> statement-breakpoint
CREATE TRIGGER "boq_section_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "boq_section"
FOR EACH ROW EXECUTE FUNCTION "boq_draft_only"();--> statement-breakpoint
ALTER TABLE "boq_revision" ADD COLUMN "private_to_org_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_revision" ADD COLUMN "workflow_instance_id" uuid;--> statement-breakpoint
-- The migrator is held by FORCE row security and would change no row without a word (as in p_due).
ALTER TABLE "boq_revision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boq_bill" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "boq_revision" r SET "private_to_org_id" = b."owner_org_id" FROM "boq_bill" b WHERE b."tenant_id" = r."tenant_id" AND b."id" = r."bill_id" AND r."status" = 'draft';--> statement-breakpoint
ALTER TABLE "boq_bill" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boq_revision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "boq_draft_private" ON "boq_revision" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (coalesce(private_to_org_id, nullif(current_setting('app.party_org_id', true), '')::uuid) = nullif(current_setting('app.party_org_id', true), '')::uuid);
CREATE POLICY "boq_with_revision" ON "boq_section" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from boq_revision r where r.tenant_id = boq_section.tenant_id and r.id = boq_section.revision_id));--> statement-breakpoint
CREATE POLICY "boq_with_revision" ON "boq_item" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from boq_revision r where r.tenant_id = boq_item.tenant_id and r.id = boq_item.revision_id));--> statement-breakpoint
-- A revision is opened as a draft by the company that owns the bill and never becomes one again.
-- That company sends it; the employer or the engineer of the contract returns it; only the employer
-- approves it. Row security decides who reaches the row, this decides what each may make of it.
CREATE FUNCTION "boq_revision_moves"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  seat uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  bill record;
  roles text[];
BEGIN
  SELECT owner_org_id, contract_id INTO bill FROM boq_bill WHERE tenant_id = NEW.tenant_id AND id = NEW.bill_id;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR (caller IS NOT NULL AND caller IS DISTINCT FROM bill.owner_org_id) THEN
      RAISE EXCEPTION 'a revision is opened as a draft by the company that owns the bill' USING ERRCODE = 'check_violation';
    END IF;
    NEW.private_to_org_id := bill.owner_org_id;
    RETURN NEW;
  END IF;
  NEW.private_to_org_id := CASE WHEN NEW.status = 'draft' THEN bill.owner_org_id END;
  -- The review of a revision is set once, by sending it.
  IF NEW.workflow_instance_id IS DISTINCT FROM OLD.workflow_instance_id
    AND NOT (OLD.status = 'draft' AND NEW.status = 'submitted')
  THEN
    RAISE EXCEPTION 'the review of a revision does not change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  SELECT coalesce(array_agg(role), '{}') INTO roles FROM contract_party
   WHERE tenant_id = NEW.tenant_id AND contract_id = bill.contract_id AND participant_id = seat;
  IF (OLD.status = 'draft' AND NEW.status = 'submitted' AND caller = bill.owner_org_id)
    OR (OLD.status = 'submitted' AND NEW.status = 'returned' AND caller <> bill.owner_org_id AND roles && ARRAY['employer', 'engineer'])
    OR (OLD.status = 'submitted' AND NEW.status = 'approved' AND caller <> bill.owner_org_id AND 'employer' = ANY (roles))
    OR (OLD.status = 'approved' AND NEW.status = 'superseded' AND 'employer' = ANY (roles))
    OR (OLD.status = 'returned' AND NEW.status = 'superseded' AND caller = bill.owner_org_id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'this revision does not move from % to % for this company', OLD.status, NEW.status USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "boq_revision_moves" BEFORE INSERT OR UPDATE ON "boq_revision"
FOR EACH ROW EXECUTE FUNCTION "boq_revision_moves"();--> statement-breakpoint
-- A frozen price is the working price of an item of a draft, and it stays only if that draft is
-- sent in the same transaction: otherwise it could be written early and left behind.
CREATE FUNCTION "boq_agreed_price_of_draft"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT status FROM boq_revision WHERE tenant_id = NEW.tenant_id AND id = NEW.revision_id FOR SHARE) IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'prices are frozen from only a draft revision' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM boq_item_price p
     WHERE p.tenant_id = NEW.tenant_id AND p.item_id = NEW.item_id AND p.currency = NEW.currency
       AND (p.rate_minor, p.lump_sum_minor) IS NOT DISTINCT FROM (NEW.rate_minor, NEW.lump_sum_minor)
  ) THEN
    RAISE EXCEPTION 'a frozen price is the working price of its item' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "boq_agreed_price_of_draft" BEFORE INSERT ON "boq_agreed_price"
FOR EACH ROW EXECUTE FUNCTION "boq_agreed_price_of_draft"();--> statement-breakpoint
CREATE FUNCTION "boq_agreed_price_sent"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT status FROM boq_revision WHERE tenant_id = NEW.tenant_id AND id = NEW.revision_id) = 'draft' THEN
    RAISE EXCEPTION 'a frozen price is written with the revision it belongs to, when that is sent' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "boq_agreed_price_sent" AFTER INSERT ON "boq_agreed_price"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "boq_agreed_price_sent"();--> statement-breakpoint
CREATE POLICY "boq_agreed_price_active_insert" ON "boq_agreed_price" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "boq_agreed_price_active_update" ON "boq_agreed_price" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (exists (select 1 from participants p where p.tenant_id = "boq_agreed_price"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "boq_review_price_comment_active_insert" ON "boq_review_price_comment" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "boq_review_price_comment_active_update" ON "boq_review_price_comment" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (exists (select 1 from participants p where p.tenant_id = "boq_review_price_comment"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
-- The contract says who reads the prices and who approves, so it stands once anything was sent.
CREATE FUNCTION "boq_bill_contract_stands"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.contract_id IS NOT DISTINCT FROM OLD.contract_id THEN RETURN NEW; END IF;
  IF nullif(current_setting('app.party_org_id', true), '')::uuid IS DISTINCT FROM OLD.owner_org_id
    OR EXISTS (SELECT 1 FROM boq_revision r WHERE r.tenant_id = OLD.tenant_id AND r.bill_id = OLD.id AND r.status <> 'draft')
  THEN
    RAISE EXCEPTION 'the contract of a bill stands once a revision was sent' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "boq_bill_contract_stands" BEFORE UPDATE OF "contract_id" ON "boq_bill"
FOR EACH ROW EXECUTE FUNCTION "boq_bill_contract_stands"();--> statement-breakpoint
-- A comment is raised in the caller's own company's name. The company that owns the bill answers
-- it; the company that raised it accepts the answer or sends it back. A closed one stays closed.
CREATE FUNCTION "boq_comment_turns"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  owner uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.raised_by_org_id IS DISTINCT FROM caller OR NEW.status <> 'open' OR NEW.answer IS NOT NULL THEN
      RAISE EXCEPTION 'a comment is raised open, by the caller' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT owner_org_id INTO owner FROM boq_bill WHERE tenant_id = NEW.tenant_id AND id = NEW.bill_id;
  IF OLD.status = 'open' AND NEW.status = 'answered' AND caller = owner THEN RETURN NEW; END IF;
  IF OLD.status = 'answered' AND NEW.status IN ('closed', 'open') AND caller = OLD.raised_by_org_id
    AND (NEW.answer, NEW.answered_by, NEW.answered_at) IS NOT DISTINCT FROM (OLD.answer, OLD.answered_by, OLD.answered_at)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'this comment does not take that change from this company' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "boq_review_comment_turns" BEFORE INSERT OR UPDATE ON "boq_review_comment"
FOR EACH ROW EXECUTE FUNCTION "boq_comment_turns"();--> statement-breakpoint
CREATE TRIGGER "boq_review_price_comment_turns" BEFORE INSERT OR UPDATE ON "boq_review_price_comment"
FOR EACH ROW EXECUTE FUNCTION "boq_comment_turns"();--> statement-breakpoint
CREATE TRIGGER "boq_review_comment_bump_row_version" BEFORE UPDATE ON "boq_review_comment"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "boq_review_price_comment_bump_row_version" BEFORE UPDATE ON "boq_review_price_comment"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "boq_agreed_price" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boq_review_comment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('boq_review_comment'::regclass, 'boq_bill', 'bill_id');--> statement-breakpoint
ALTER TABLE "boq_review_price_comment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Agreed prices are written once and never changed or removed.
GRANT SELECT, INSERT ON "boq_agreed_price", "boq_review_comment", "boq_review_price_comment" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "answer", "answered_by", "answered_at") ON "boq_review_comment", "boq_review_price_comment" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "workflow_instance_id") ON "boq_revision" TO "pm_app";
-- Rollback: drop boq_review_price_comment, boq_review_comment and boq_agreed_price, the two draft
-- triggers and the functions above, then restore boq_revision_status_valid and drop boq_bill_contract_uq.
