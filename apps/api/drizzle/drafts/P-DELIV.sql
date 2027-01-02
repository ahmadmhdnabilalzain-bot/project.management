-- P-DELIV (L61-DELIV): the delivery log, one delivery note and its lines. Class WSH, no money.
-- Rollback: drop "delivery_lines" and then "deliveries". Nothing else references them.
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"holder_org_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"supplier_name" text NOT NULL,
	"delivery_note_no" text,
	"po_ref" text,
	"expected_on" date NOT NULL,
	"received_on" date,
	"status" text DEFAULT 'expected' NOT NULL,
	"cancel_reason" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "deliveries_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "deliveries_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "deliveries_status_valid" CHECK ("deliveries"."status" in ('expected', 'received', 'cancelled')),
	CONSTRAINT "deliveries_received_dated" CHECK (("deliveries"."status" = 'received') = ("deliveries"."received_on" is not null)),
	CONSTRAINT "deliveries_cancel_reasoned" CHECK (("deliveries"."status" = 'cancelled') = ("deliveries"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "deliveries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "delivery_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text NOT NULL,
	"uom" text NOT NULL,
	"expected_qty" numeric(18, 3) NOT NULL,
	"received_qty" numeric(18, 3),
	"batch_no" text,
	"material_submittal_id" uuid,
	"state" text DEFAULT 'expected' NOT NULL,
	CONSTRAINT "delivery_lines_no_uq" UNIQUE("tenant_id","delivery_id","line_no"),
	CONSTRAINT "delivery_lines_state_valid" CHECK ("delivery_lines"."state" in ('expected', 'received', 'awaiting_inspection', 'inspected_unlinked', 'accepted', 'quarantined', 'returned', 'scrapped', 'cancelled')),
	CONSTRAINT "delivery_lines_expected_positive" CHECK ("delivery_lines"."expected_qty" > 0),
	CONSTRAINT "delivery_lines_received_positive" CHECK ("delivery_lines"."received_qty" > 0)
);
--> statement-breakpoint
ALTER TABLE "delivery_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_holder_fk" FOREIGN KEY ("tenant_id","holder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_delivery_fk" FOREIGN KEY ("tenant_id","project_id","delivery_id") REFERENCES "public"."deliveries"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "deliveries_recent_idx" ON "deliveries" USING btree ("tenant_id","project_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "deliveries_owner_idx" ON "deliveries" USING btree ("tenant_id","owner_org_id");
--> statement-breakpoint
CREATE INDEX "deliveries_holder_idx" ON "deliveries" USING btree ("tenant_id","holder_org_id");
--> statement-breakpoint
CREATE INDEX "deliveries_wbs_idx" ON "deliveries" USING btree ("tenant_id","project_id","wbs_node_id");
--> statement-breakpoint
CREATE INDEX "delivery_lines_delivery_idx" ON "delivery_lines" USING btree ("tenant_id","project_id","delivery_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "deliveries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("deliveries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deliveries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("deliveries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deliveries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "delivery_lines" AS PERMISSIVE FOR ALL TO "pm_app" USING ("delivery_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "delivery_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("delivery_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "delivery_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "deliveries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "delivery_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "deliveries" FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON "delivery_lines" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON "deliveries" TO "pm_app";
--> statement-breakpoint
-- Only what a change, a receipt or a cancellation writes: whose delivery it is never changes.
GRANT UPDATE ("cancel_reason", "delivery_note_no", "expected_on", "holder_org_id", "po_ref",
	"received_on", "row_version", "status", "supplier_name", "updated_at", "updated_by",
	"wbs_node_id") ON "deliveries" TO "pm_app";
--> statement-breakpoint
-- Lines of a delivery that is still expected are replaced as a whole, so they may be removed.
GRANT SELECT, INSERT, DELETE ON "delivery_lines" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("batch_no", "received_qty", "state") ON "delivery_lines" TO "pm_app";
