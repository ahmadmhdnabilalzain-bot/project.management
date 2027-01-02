-- P-PURCH2B (design purchasing.md section 4): a requisition and an order are closed. A requisition
-- closes by hand, or by itself once all of it is on issued orders; only the second opens again.
ALTER TABLE "purchase_requisition" ADD COLUMN "closed_how" text;
--> statement-breakpoint
ALTER TABLE "purchase_requisition" DROP CONSTRAINT "purchase_requisition_status_valid";
--> statement-breakpoint
ALTER TABLE "purchase_requisition" ADD CONSTRAINT "purchase_requisition_status_valid" CHECK ("purchase_requisition"."status" in ('draft', 'submitted', 'approved', 'closed', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "purchase_requisition" DROP CONSTRAINT "purchase_requisition_approver_named";
--> statement-breakpoint
ALTER TABLE "purchase_requisition" ADD CONSTRAINT "purchase_requisition_approver_named" CHECK ("purchase_requisition"."status" not in ('approved', 'closed') or "purchase_requisition"."approved_by" is not null);
--> statement-breakpoint
ALTER TABLE "purchase_requisition" ADD CONSTRAINT "purchase_requisition_closed_how" CHECK (("purchase_requisition"."status" = 'closed') = ("purchase_requisition"."closed_how" is not null) and ("purchase_requisition"."closed_how" is null or "purchase_requisition"."closed_how" in ('ordered', 'by_hand')));
--> statement-breakpoint
ALTER TABLE "purchase_order" DROP CONSTRAINT "purchase_order_status_valid";
--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_status_valid" CHECK ("purchase_order"."status" in ('draft', 'pending', 'approved', 'issued', 'closed', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "purchase_order" DROP CONSTRAINT "purchase_order_approver_named";
--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_approver_named" CHECK ("purchase_order"."status" not in ('approved', 'issued', 'closed') or "purchase_order"."approved_by" is not null);
--> statement-breakpoint
GRANT UPDATE ("closed_how") ON "purchase_requisition" TO "pm_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pm_purchase_header_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  -- Every column that is not part of what the record says.
  bookkeeping constant text[] := ARRAY['status', 'submitted_by', 'approved_by', 'approved_at',
    'decision_note', 'issued_at', 'prepared_by', 'authored_by', 'updated_by', 'updated_at', 'row_version', 'closed_how'];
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
DROP TRIGGER "purchase_requisition_guard" ON "purchase_requisition";
--> statement-breakpoint
CREATE TRIGGER "purchase_requisition_guard" BEFORE INSERT OR UPDATE ON "purchase_requisition"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_header_guard(
    'draft>submitted', 'submitted>approved', 'submitted>draft', 'draft>cancelled',
    'approved>closed', 'closed>approved');
--> statement-breakpoint
DROP TRIGGER "purchase_order_guard" ON "purchase_order";
--> statement-breakpoint
CREATE TRIGGER "purchase_order_guard" BEFORE INSERT OR UPDATE ON "purchase_order"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_header_guard(
    'draft>pending', 'pending>approved', 'pending>draft', 'approved>draft', 'approved>issued',
    'draft>cancelled', 'pending>cancelled', 'approved>cancelled', 'issued>cancelled',
    'issued>closed');
--> statement-breakpoint
-- Nothing is closed over an order that is still to be issued (it could not be changed again), and a
-- requisition somebody closed stays closed.
CREATE FUNCTION pm_purchase_requisition_closing_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status = 'approved' AND OLD.closed_how IS DISTINCT FROM 'ordered' THEN
    RAISE EXCEPTION 'a requisition closed by hand stays closed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' AND EXISTS (
    SELECT 1 FROM purchase_requisition_line line
      JOIN purchase_order_line taken ON taken.requisition_line_id = line.id
      JOIN purchase_order header ON header.id = taken.order_id
     WHERE line.requisition_id = NEW.id AND header.status IN ('draft', 'pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'an order that is not issued yet takes from this requisition'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_requisition_open_orders';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_requisition_closing_guard" BEFORE UPDATE OF status ON "purchase_requisition"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_requisition_closing_guard();
