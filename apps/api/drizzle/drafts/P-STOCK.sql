-- P-STOCK (L61-DELIV): stock on site, quantities only, and the link from a delivery line to its
-- material inspection. Number it after P-DELIV, whose "delivery_lines" it extends. Class WSH.
-- Rollback: drop "site_stock_ledger" and "site_stock_balances"; drop the four added columns of
-- "delivery_lines" and its constraint "delivery_lines_scope_uq".
ALTER TABLE "delivery_lines" ADD COLUMN "inspection_id" uuid;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD COLUMN "disposition" text;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD COLUMN "disposition_reason" text;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD COLUMN "quarantined_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_scope_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_lines_inspection_uq" ON "delivery_lines" USING btree ("tenant_id","inspection_id") WHERE "delivery_lines"."inspection_id" is not null;
--> statement-breakpoint
CREATE TABLE "site_stock_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"holder_org_id" uuid NOT NULL,
	"material_submittal_id" uuid NOT NULL,
	"uom" text NOT NULL,
	"on_hand" numeric(18, 3) DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_stock_balances_material_uq" UNIQUE("tenant_id","project_id","owner_org_id","holder_org_id","material_submittal_id"),
	CONSTRAINT "site_stock_balances_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "site_stock_balances_not_negative" CHECK ("site_stock_balances"."on_hand" >= 0)
);
--> statement-breakpoint
ALTER TABLE "site_stock_balances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "site_stock_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"balance_id" uuid NOT NULL,
	"movement_type" text NOT NULL,
	"qty_delta" numeric(18, 3) NOT NULL,
	"delivery_line_id" uuid,
	"issued_to_wbs_node_id" uuid,
	"adjustment_kind" text,
	"reason" text,
	"occurred_on" date NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"actor_org_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_stock_ledger_type_valid" CHECK ("site_stock_ledger"."movement_type" in ('receipt', 'issue', 'adjustment')),
	CONSTRAINT "site_stock_ledger_delta_moves" CHECK ("site_stock_ledger"."qty_delta" <> 0),
	CONSTRAINT "site_stock_ledger_sign" CHECK (("site_stock_ledger"."movement_type" <> 'receipt' or "site_stock_ledger"."qty_delta" > 0) and ("site_stock_ledger"."movement_type" <> 'issue' or "site_stock_ledger"."qty_delta" < 0)),
	CONSTRAINT "site_stock_ledger_adjustment_reasoned" CHECK ("site_stock_ledger"."movement_type" <> 'adjustment' or ("site_stock_ledger"."adjustment_kind" is not null and length(btrim(coalesce("site_stock_ledger"."reason", ''))) >= 10))
);
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "site_stock_balances" ADD CONSTRAINT "site_stock_balances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_balances" ADD CONSTRAINT "site_stock_balances_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_balances" ADD CONSTRAINT "site_stock_balances_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_balances" ADD CONSTRAINT "site_stock_balances_holder_fk" FOREIGN KEY ("tenant_id","holder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_balance_fk" FOREIGN KEY ("tenant_id","project_id","balance_id") REFERENCES "public"."site_stock_balances"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_line_fk" FOREIGN KEY ("tenant_id","project_id","delivery_line_id") REFERENCES "public"."delivery_lines"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_wbs_fk" FOREIGN KEY ("tenant_id","project_id","issued_to_wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_actor_fk" FOREIGN KEY ("tenant_id","actor_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" ADD CONSTRAINT "site_stock_ledger_actor_org_fk" FOREIGN KEY ("tenant_id","actor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "site_stock_balances_recent_idx" ON "site_stock_balances" USING btree ("tenant_id","project_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "site_stock_balances_owner_idx" ON "site_stock_balances" USING btree ("tenant_id","owner_org_id");
--> statement-breakpoint
CREATE INDEX "site_stock_balances_holder_idx" ON "site_stock_balances" USING btree ("tenant_id","holder_org_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "site_stock_ledger_receipt_uq" ON "site_stock_ledger" USING btree ("tenant_id","delivery_line_id") WHERE "site_stock_ledger"."movement_type" = 'receipt';
--> statement-breakpoint
CREATE INDEX "site_stock_ledger_balance_idx" ON "site_stock_ledger" USING btree ("tenant_id","project_id","balance_id","recorded_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "site_stock_ledger_line_idx" ON "site_stock_ledger" USING btree ("tenant_id","project_id","delivery_line_id");
--> statement-breakpoint
CREATE INDEX "site_stock_ledger_wbs_idx" ON "site_stock_ledger" USING btree ("tenant_id","project_id","issued_to_wbs_node_id");
--> statement-breakpoint
CREATE INDEX "site_stock_ledger_actor_idx" ON "site_stock_ledger" USING btree ("tenant_id","actor_user_id");
--> statement-breakpoint
CREATE INDEX "site_stock_ledger_actor_org_idx" ON "site_stock_ledger" USING btree ("tenant_id","actor_org_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "site_stock_balances" AS PERMISSIVE FOR ALL TO "pm_app" USING ("site_stock_balances"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "site_stock_balances"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("site_stock_balances"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "site_stock_balances"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "site_stock_ledger" AS PERMISSIVE FOR ALL TO "pm_app" USING ("site_stock_ledger"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "site_stock_ledger"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("site_stock_ledger"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "site_stock_ledger"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "site_stock_balances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "site_stock_balances" FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "site_stock_balances" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "site_stock_ledger" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "site_stock_ledger" FROM PUBLIC;
--> statement-breakpoint
-- The ledger is append-only: no update and no delete (DS-5).
GRANT SELECT, INSERT ON "site_stock_ledger" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("disposition", "disposition_reason", "inspection_id", "material_submittal_id",
	"quarantined_at")
	ON "delivery_lines" TO "pm_app";
