-- Receipt against an order (design purchasing.md, PU-7). Stands on the drafts P-DELIV and P-PURCH1.
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id");
--> statement-breakpoint
CREATE TABLE "purchase_receipt_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"delivery_line_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	-- A link taken back stays, with who took it back: the history of the receipt.
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "purchase_receipt_link_removal_complete" CHECK (num_nonnulls("purchase_receipt_link"."removed_at", "purchase_receipt_link"."removed_by") in (0, 2))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_receipt_link_once_uq" ON "purchase_receipt_link" USING btree ("tenant_id","owner_org_id","delivery_line_id") WHERE "purchase_receipt_link"."removed_at" is null;
--> statement-breakpoint
ALTER TABLE "purchase_receipt_link" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_receipt_link" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_receipt_link" ADD CONSTRAINT "purchase_receipt_link_line_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","order_line_id") REFERENCES "public"."purchase_order_line"("tenant_id","project_id","owner_org_id","id");
--> statement-breakpoint
CREATE INDEX "purchase_receipt_link_line_idx" ON "purchase_receipt_link" USING btree ("tenant_id","order_line_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "purchase_receipt_link" AS PERMISSIVE FOR ALL TO "pm_app" USING ("purchase_receipt_link"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_receipt_link"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("purchase_receipt_link"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "purchase_receipt_link"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "purchase_receipt_link" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("purchase_receipt_link"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("purchase_receipt_link"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
-- Goods are counted against an issued order only. The header is locked, so an order is not
-- cancelled while a receipt is being written.
CREATE FUNCTION pm_purchase_receipt_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  header_status text;
BEGIN
  SELECT header.status INTO header_status
    FROM purchase_order_line line
    JOIN purchase_order header ON header.id = line.order_id
   WHERE line.id = COALESCE(NEW.order_line_id, OLD.order_line_id)
     FOR UPDATE OF header;
  IF header_status IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'goods are received against an issued order'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_step_allowed';
  END IF;
  -- The one change of a link is taking it back, once.
  IF TG_OP = 'UPDATE' AND (OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL) THEN
    RAISE EXCEPTION 'a receipt link is taken back once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_content_frozen';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_receipt_link_guard" BEFORE INSERT OR UPDATE ON "purchase_receipt_link"
  FOR EACH ROW EXECUTE FUNCTION pm_purchase_receipt_guard();
--> statement-breakpoint
-- An order with goods counted against it is not cancelled.
CREATE FUNCTION pm_purchase_order_received_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM purchase_receipt_link link
      JOIN purchase_order_line line ON line.id = link.order_line_id
     WHERE line.order_id = NEW.id AND link.removed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'goods were received against this order'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_received';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "purchase_order_received_guard" BEFORE UPDATE OF status ON "purchase_order"
  FOR EACH ROW WHEN (NEW.status = 'cancelled')
  EXECUTE FUNCTION pm_purchase_order_received_guard();
--> statement-breakpoint
GRANT SELECT, INSERT ON "purchase_receipt_link" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("removed_at", "removed_by") ON "purchase_receipt_link" TO "pm_app";
