-- Purchasing, requisition and order (P-PURCH1, design docs/design/purchasing.md).
-- Every table is class PRV. Below the generated part: forced row security, the rules the
-- database holds itself (steps, frozen content, quantities) and column grants.
CREATE TABLE "purchase_order_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"requisition_line_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"amount_minor" bigint GENERATED ALWAYS AS (round(quantity * unit_price_minor)::bigint) STORED NOT NULL,
	CONSTRAINT "purchase_order_line_no_uq" UNIQUE("tenant_id","order_id","line_no"),
	CONSTRAINT "purchase_order_line_once_uq" UNIQUE("tenant_id","order_id","requisition_line_id"),
	CONSTRAINT "purchase_order_line_quantity_positive" CHECK ("purchase_order_line"."quantity" > 0),
	CONSTRAINT "purchase_order_line_price_valid" CHECK ("purchase_order_line"."unit_price_minor" between 0 and 100000000000),
	CONSTRAINT "purchase_order_line_amount_valid" CHECK ("purchase_order_line"."amount_minor" <= 10000000000000)
);
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"ref" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"currency" char(3) DEFAULT 'AED' NOT NULL,
	"payment_terms" text NOT NULL,
	"delivery_date" date NOT NULL,
	"delivery_place" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"prepared_by" uuid NOT NULL,
	"authored_by" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"submitted_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"decision_note" text,
	"issued_at" timestamp with time zone,
	CONSTRAINT "purchase_order_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "purchase_order_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "purchase_order_status_valid" CHECK ("purchase_order"."status" in ('draft', 'pending', 'approved', 'issued', 'cancelled')),
	CONSTRAINT "purchase_order_approver_named" CHECK ("purchase_order"."status" not in ('approved', 'issued') or "purchase_order"."approved_by" is not null),
	CONSTRAINT "purchase_order_second_person" CHECK ("purchase_order"."approved_by" is null or not ("purchase_order"."approved_by" = any("purchase_order"."authored_by")))
);
--> statement-breakpoint
ALTER TABLE "purchase_order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_requisition_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"requisition_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	CONSTRAINT "purchase_requisition_line_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "purchase_requisition_line_no_uq" UNIQUE("tenant_id","requisition_id","line_no"),
	CONSTRAINT "purchase_requisition_line_quantity_positive" CHECK ("purchase_requisition_line"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_requisition_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_requisition" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"ref" text NOT NULL,
	"needed_by" date NOT NULL,
	"purpose" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"prepared_by" uuid NOT NULL,
	"authored_by" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"submitted_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "purchase_requisition_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "purchase_requisition_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "purchase_requisition_status_valid" CHECK ("purchase_requisition"."status" in ('draft', 'submitted', 'approved', 'cancelled')),
	CONSTRAINT "purchase_requisition_approver_named" CHECK ("purchase_requisition"."status" <> 'approved' or "purchase_requisition"."approved_by" is not null),
	CONSTRAINT "purchase_requisition_second_person" CHECK ("purchase_requisition"."approved_by" is null or not ("purchase_requisition"."approved_by" = any("purchase_requisition"."authored_by")))
);
--> statement-breakpoint
ALTER TABLE "purchase_requisition" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_supplier" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"trade_licence_number" text,
	"licence_expires_on" date,
	"tax_number" text,
	"status" text DEFAULT 'proposed' NOT NULL,
	"approval_note" text,
	"suspended_by" uuid,
	"authored_by" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	CONSTRAINT "purchase_supplier_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "purchase_supplier_note_valid" CHECK (length(btrim("purchase_supplier"."approval_note")) between 1 and 500),
	CONSTRAINT "purchase_supplier_status_valid" CHECK ("purchase_supplier"."status" in ('proposed', 'approved', 'suspended', 'ended')),
	CONSTRAINT "purchase_supplier_name_valid" CHECK (length(btrim("purchase_supplier"."name")) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "purchase_supplier" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_header_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","order_id") REFERENCES "public"."purchase_order"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_requisition_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","requisition_line_id") REFERENCES "public"."purchase_requisition_line"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_supplier_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","supplier_id") REFERENCES "public"."purchase_supplier"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_line" ADD CONSTRAINT "purchase_requisition_line_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_line" ADD CONSTRAINT "purchase_requisition_line_header_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","requisition_id") REFERENCES "public"."purchase_requisition"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition" ADD CONSTRAINT "purchase_requisition_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition" ADD CONSTRAINT "purchase_requisition_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_supplier" ADD CONSTRAINT "purchase_supplier_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_supplier" ADD CONSTRAINT "purchase_supplier_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_line_requisition_idx" ON "purchase_order_line" USING btree ("tenant_id","requisition_line_id");--> statement-breakpoint
CREATE INDEX "purchase_order_list_idx" ON "purchase_order" USING btree ("tenant_id","project_id","owner_org_id","created_at","id");--> statement-breakpoint
CREATE INDEX "purchase_requisition_list_idx" ON "purchase_requisition" USING btree ("tenant_id","project_id","owner_org_id","created_at","id");--> statement-breakpoint
CREATE INDEX "purchase_supplier_list_idx" ON "purchase_supplier" USING btree ("tenant_id","project_id","owner_org_id","created_at","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_order_line" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_order_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order_line"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_order_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order_line"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_order_line" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_order_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_order_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_order" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_order"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_order"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_order" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_order"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_order"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_requisition_line" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_requisition_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_requisition_line"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_requisition_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_requisition_line"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_requisition_line" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_requisition_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_requisition_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_requisition" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_requisition"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_requisition"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_requisition"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_requisition"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_requisition" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_requisition"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_requisition"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_supplier" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_supplier"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_supplier"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_supplier"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_supplier"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_supplier" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_supplier"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_supplier"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "purchase_supplier" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_requisition" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_requisition_line" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "purchase_supplier_bump_row_version" BEFORE UPDATE ON "purchase_supplier"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "purchase_requisition_bump_row_version" BEFORE UPDATE ON "purchase_requisition"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "purchase_order_bump_row_version" BEFORE UPDATE ON "purchase_order"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- A status moves along design section 4 only, and what a record says changes only in draft.
CREATE FUNCTION pm_purchase_header_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  -- Every column that is not part of what the record says.
  bookkeeping constant text[] := ARRAY['status', 'submitted_by', 'approved_by', 'approved_at',
    'decision_note', 'issued_at', 'prepared_by', 'authored_by', 'updated_by', 'updated_at', 'row_version'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a purchasing record starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
    END IF;
    NEW.authored_by := ARRAY[NEW.updated_by];
    RETURN NEW;
  END IF;
  -- Whoever writes or sends a draft is remembered for good. The application cannot write this.
  NEW.authored_by := OLD.authored_by;
  IF OLD.status = 'draft' AND NOT (NEW.updated_by = ANY (NEW.authored_by)) THEN
    NEW.authored_by := NEW.authored_by || NEW.updated_by;
  END IF;
  IF NEW.status <> OLD.status AND NOT (OLD.status || '>' || NEW.status = ANY (TG_ARGV)) THEN
    RAISE EXCEPTION 'this step cannot be taken from %', OLD.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  IF OLD.status <> 'draft' AND to_jsonb(NEW) - bookkeeping IS DISTINCT FROM to_jsonb(OLD) - bookkeeping THEN
    RAISE EXCEPTION 'only a draft is changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  -- The approval belongs to what was approved: a draft carries none.
  IF NEW.status = 'draft' AND NEW.approved_by IS NOT NULL THEN
    RAISE EXCEPTION 'a draft carries no approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  -- Who approved is set by the approval and by nothing else.
  IF NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NEW.approved_by IS NOT NULL
     AND NOT (NEW.status = 'approved' AND OLD.status <> 'approved') THEN
    RAISE EXCEPTION 'an approver is named by the approval only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_requisition_guard" BEFORE INSERT OR UPDATE ON "purchase_requisition"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_header_guard(
    'draft>submitted', 'submitted>approved', 'submitted>draft', 'draft>cancelled');
--> statement-breakpoint
CREATE TRIGGER "purchase_order_guard" BEFORE INSERT OR UPDATE ON "purchase_order"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_header_guard(
    'draft>pending', 'pending>approved', 'pending>draft', 'approved>draft', 'approved>issued',
    'draft>cancelled', 'pending>cancelled', 'approved>cancelled', 'issued>cancelled');
--> statement-breakpoint
-- A supplier is approved by a second person, so what was approved cannot be changed quietly: new
-- details ask for a new approval, and who the supplier is stays once an order has left draft. A
-- suspension is lifted by neither its proposer nor the person who suspended, and `ended` is final.
CREATE FUNCTION pm_purchase_supplier_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  identity_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'a supplier starts as proposed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
    END IF;
    NEW.authored_by := ARRAY[NEW.updated_by];
    NEW.suspended_by := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'an ended supplier stays ended'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  NEW.authored_by := OLD.authored_by;
  -- Who suspended is kept from the step into the suspension, whoever writes afterwards.
  NEW.suspended_by := CASE
    WHEN NEW.status = 'suspended' AND OLD.status <> 'suspended' THEN NEW.updated_by
    ELSE OLD.suspended_by
  END;
  identity_changed := (NEW.name, NEW.trade_licence_number, NEW.tax_number)
    IS DISTINCT FROM (OLD.name, OLD.trade_licence_number, OLD.tax_number);
  IF identity_changed AND EXISTS (
    SELECT 1 FROM purchase_order WHERE supplier_id = OLD.id AND status <> 'draft'
  ) THEN
    RAISE EXCEPTION 'the identity of a supplier with orders is fixed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  IF identity_changed OR NEW.licence_expires_on IS DISTINCT FROM OLD.licence_expires_on THEN
    IF NOT (NEW.updated_by = ANY (NEW.authored_by)) THEN
      NEW.authored_by := NEW.authored_by || NEW.updated_by;
    END IF;
    IF NEW.status = 'approved' AND NEW.status = OLD.status THEN
      NEW.status := 'proposed';
    END IF;
  END IF;
  -- Approving is a second person's act: never one who wrote the details.
  IF ((NEW.status = 'approved' AND NEW.status <> OLD.status)
      OR NEW.approval_note IS DISTINCT FROM OLD.approval_note)
     AND NEW.updated_by = ANY (NEW.authored_by) THEN
    RAISE EXCEPTION 'a supplier is approved by a second person'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_supplier_second_person';
  END IF;
  IF OLD.status = 'suspended' AND NEW.status = 'approved'
     AND NEW.updated_by = OLD.suspended_by THEN
    RAISE EXCEPTION 'a suspension is lifted by another person than the one who suspended'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_supplier_second_person';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_supplier_guard" BEFORE INSERT OR UPDATE ON "purchase_supplier"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_supplier_guard();
--> statement-breakpoint
-- An order that leaves draft holds its supplier still, so a change of identity cannot pass it.
CREATE FUNCTION pm_purchase_order_supplier_lock() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM purchase_supplier WHERE id = NEW.supplier_id FOR SHARE;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_supplier_lock" BEFORE UPDATE OF status ON "purchase_order"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_order_supplier_lock();
--> statement-breakpoint
-- Lines are written only while their header is a draft. The header row is locked, so a submit
-- and a change of lines cannot pass each other.
CREATE FUNCTION pm_purchase_requisition_line_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  header_status text;
BEGIN
  SELECT status INTO header_status FROM purchase_requisition
   WHERE id = COALESCE(NEW.requisition_id, OLD.requisition_id) FOR UPDATE;
  IF header_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'only the lines of a draft are changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_requisition_line_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "purchase_requisition_line"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_requisition_line_guard();
--> statement-breakpoint
-- An order line also takes its quantity from an approved requisition line, and all live orders
-- together never take more than was asked for. The requisition is locked for the sum.
CREATE FUNCTION pm_purchase_order_line_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  header_status text;
  asked numeric;
  requisition_status text;
  taken numeric;
BEGIN
  SELECT status INTO header_status FROM purchase_order
   WHERE id = COALESCE(NEW.order_id, OLD.order_id) FOR UPDATE;
  IF header_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'only the lines of a draft are changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT line.quantity, header.status INTO asked, requisition_status
    FROM purchase_requisition_line line
    JOIN purchase_requisition header ON header.id = line.requisition_id
   WHERE line.id = NEW.requisition_line_id
     -- The header is locked, not the line: the application may lock a row only where it may
     -- update one, and a line is never updated.
     FOR UPDATE OF header;
  IF requisition_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'an order takes lines of approved requisitions only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_line_approved';
  END IF;
  SELECT COALESCE(sum(other.quantity), 0) INTO taken
    FROM purchase_order_line other
    JOIN purchase_order header ON header.id = other.order_id
   WHERE other.requisition_line_id = NEW.requisition_line_id
     AND other.id <> NEW.id
     AND header.status <> 'cancelled';
  IF taken + NEW.quantity > asked THEN
    RAISE EXCEPTION 'more than the requisition line has left'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_line_within_requisition';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_line_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "purchase_order_line"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_order_line_guard();
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_supplier" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_requisition" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_requisition_line" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_order" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_order_line" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("name", "trade_licence_number", "licence_expires_on", "tax_number", "status", "approval_note", "updated_by", "updated_at") ON "purchase_supplier" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("needed_by", "purpose", "status", "prepared_by", "submitted_by", "approved_by", "approved_at", "decision_note", "updated_by", "updated_at") ON "purchase_requisition" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("supplier_id", "payment_terms", "delivery_date", "delivery_place", "issued_at", "status", "prepared_by", "submitted_by", "approved_by", "approved_at", "decision_note", "updated_by", "updated_at") ON "purchase_order" TO "pm_app";
--> statement-breakpoint
-- The lines of a draft are replaced as a whole; the guards refuse it at any other time.
GRANT DELETE ON "purchase_requisition_line", "purchase_order_line" TO "pm_app";
