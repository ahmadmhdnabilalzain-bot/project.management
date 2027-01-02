-- The material hold (design purchasing.md, PU-9). Stands on the draft P-PURCH1.
ALTER TABLE "purchase_order_line" ADD COLUMN "submittal_id" uuid;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN "needs_material_approval" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN "waived_by" uuid;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN "waived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN "waiver_reason" text;
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_waiver_complete" CHECK (num_nonnulls("purchase_order_line"."waived_by", "purchase_order_line"."waived_at", "purchase_order_line"."waiver_reason")
        = case when "purchase_order_line"."needs_material_approval" then 0 else 3 end);
--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_waiver_reason" CHECK (btrim("purchase_order_line"."waiver_reason") <> '');
--> statement-breakpoint
-- A draft line always needs approval. While the order waits for its approver, the one change a line
-- takes is the waiver (the column grant allows no other), and never by an author of the order.
CREATE FUNCTION pm_purchase_order_line_waiver_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  header_status text;
  authors uuid[];
BEGIN
  SELECT status, authored_by INTO header_status, authors FROM purchase_order
   WHERE id = NEW.order_id FOR UPDATE;
  IF TG_OP = 'UPDATE' AND header_status = 'pending' THEN
    IF NEW.needs_material_approval OR NOT OLD.needs_material_approval THEN
      RAISE EXCEPTION 'a pending line takes a waiver and nothing else'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
    END IF;
    IF NEW.waived_by = ANY (authors) THEN
      RAISE EXCEPTION 'whoever wrote the order does not waive its hold'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_second_person';
    END IF;
  ELSIF NOT NEW.needs_material_approval THEN
    RAISE EXCEPTION 'the hold is waived only while the order waits for approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_line_waiver_guard" BEFORE INSERT OR UPDATE ON "purchase_order_line"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_order_line_waiver_guard();
--> statement-breakpoint
-- The guard of P-PURCH1 lets a pending line be updated; what may change is decided above.
CREATE OR REPLACE FUNCTION pm_purchase_order_line_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  header_status text;
  asked numeric;
  requisition_status text;
  taken numeric;
BEGIN
  SELECT status INTO header_status FROM purchase_order
   WHERE id = COALESCE(NEW.order_id, OLD.order_id) FOR UPDATE;
  IF TG_OP = 'UPDATE' AND header_status = 'pending' THEN
    RETURN NEW;
  END IF;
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
-- A waiver belongs to what was approved: an order that returns to draft loses it.
CREATE FUNCTION pm_purchase_order_waivers_end() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE purchase_order_line
     SET needs_material_approval = true, waived_by = NULL, waived_at = NULL, waiver_reason = NULL
   WHERE order_id = NEW.id AND NOT needs_material_approval;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_waivers_end" AFTER UPDATE OF status ON "purchase_order"
  FOR EACH ROW WHEN (NEW.status = 'draft' AND OLD.status <> 'draft')
  EXECUTE FUNCTION pm_purchase_order_waivers_end();
--> statement-breakpoint
GRANT UPDATE ("needs_material_approval", "waived_by", "waived_at", "waiver_reason") ON "purchase_order_line" TO "pm_app";
--> statement-breakpoint
-- The history of waivers: who, when and why stays after a return takes the waiver off its line.
CREATE TABLE "purchase_order_waiver" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"requisition_line_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"waived_by" uuid NOT NULL,
	"waived_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_order_waiver" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_order_waiver" ADD CONSTRAINT "purchase_order_waiver_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_waiver" ADD CONSTRAINT "purchase_order_waiver_header_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","order_id") REFERENCES "public"."purchase_order"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_waiver_order_idx" ON "purchase_order_waiver" USING btree ("tenant_id","order_id","waived_at");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_order_waiver" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_order_waiver"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order_waiver"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_order_waiver"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_order_waiver"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_order_waiver" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_order_waiver"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_order_waiver"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "purchase_order_waiver" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Only the function below writes the history: a direct insert runs the guard at depth 1.
CREATE FUNCTION pm_purchase_order_waiver_written_by_trigger() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'the waiver history is written by the database'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_waiver_guard" BEFORE INSERT ON "purchase_order_waiver"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_order_waiver_written_by_trigger();
--> statement-breakpoint
CREATE FUNCTION pm_purchase_order_waiver_history() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO purchase_order_waiver (tenant_id, project_id, owner_org_id, order_id,
    requisition_line_id, line_no, waived_by, waived_at, reason)
  VALUES (NEW.tenant_id, NEW.project_id, NEW.owner_org_id, NEW.order_id,
    NEW.requisition_line_id, NEW.line_no, NEW.waived_by, NEW.waived_at, NEW.waiver_reason);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_waiver_history" AFTER UPDATE ON "purchase_order_line"
  FOR EACH ROW WHEN (OLD.needs_material_approval AND NOT NEW.needs_material_approval)
  EXECUTE FUNCTION pm_purchase_order_waiver_history();
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_order_waiver" TO "pm_app";
