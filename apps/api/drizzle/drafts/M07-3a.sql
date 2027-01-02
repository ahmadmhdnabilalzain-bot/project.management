CREATE TABLE "inspection_materials" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"material_submittal_id" uuid,
	"no_mas_reason" text,
	"brand" text NOT NULL,
	"model" text,
	"batch_or_heat_no" text,
	"quantity" numeric(18, 3) NOT NULL,
	"uom" text NOT NULL,
	"po_ref" text,
	"delivery_ref" text,
	"damage_found" boolean NOT NULL,
	"damage_notes" text,
	CONSTRAINT "inspection_materials_pk" PRIMARY KEY("tenant_id","request_id"),
	CONSTRAINT "inspection_materials_approval_or_reason" CHECK (("inspection_materials"."material_submittal_id" is null) = (length(btrim(coalesce("inspection_materials"."no_mas_reason", ''))) > 0)),
	CONSTRAINT "inspection_materials_quantity_positive" CHECK ("inspection_materials"."quantity" > 0),
	CONSTRAINT "inspection_materials_damage_described" CHECK ("inspection_materials"."damage_found" = (length(btrim(coalesce("inspection_materials"."damage_notes", ''))) > 0))
);
--> statement-breakpoint
ALTER TABLE "inspection_materials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD COLUMN "kind" text DEFAULT 'work' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_materials" ADD CONSTRAINT "inspection_materials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_materials" ADD CONSTRAINT "inspection_materials_request_fk" FOREIGN KEY ("tenant_id","project_id","request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_kind_valid" CHECK ("inspection_requests"."kind" in ('work', 'material'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_materials" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_materials"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_materials"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_materials"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_materials"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "inspection_materials" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The approval the delivery was bought against, of the same project. Another module's table, so
-- the key lives here and not in the Drizzle schema.
ALTER TABLE "inspection_materials" ADD CONSTRAINT "inspection_materials_submittal_fk" FOREIGN KEY ("tenant_id","project_id","material_submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
-- What was delivered belongs to a material request and is not rewritten once that was sent.
CREATE FUNCTION "inspection_material_before_sending"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.inspection_requests r
		WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id AND r.kind = 'material'
	) OR EXISTS (
		SELECT 1 FROM public.inspection_attempts a
		WHERE a.tenant_id = NEW.tenant_id AND a.request_id = NEW.request_id AND a.submitted_at IS NOT NULL
	) THEN
		RAISE EXCEPTION 'a delivery is written on a material request before it is sent' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "inspection_materials_before_sending" BEFORE INSERT OR UPDATE ON "inspection_materials"
	FOR EACH ROW EXECUTE FUNCTION "inspection_material_before_sending"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "inspection_materials" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("material_submittal_id", "no_mas_reason", "brand", "model", "batch_or_heat_no", "quantity", "uom", "po_ref", "delivery_ref", "damage_found", "damage_notes") ON "inspection_materials" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "external_inspection_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"record_kind" text NOT NULL,
	"issuer_name" text NOT NULL,
	"reference_no" text,
	"issued_on" date NOT NULL,
	"outcome" text NOT NULL,
	"request_id" uuid,
	"wbs_node_id" uuid,
	"location_node_id" uuid,
	"handover_prerequisite" boolean DEFAULT false NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "external_inspection_records_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "external_inspection_records_kind_valid" CHECK ("external_inspection_records"."record_kind" in ('authority_certificate', 'lab_report', 'tpi_report', 'tpi_tag')),
	CONSTRAINT "external_inspection_records_outcome_valid" CHECK ("external_inspection_records"."outcome" in ('passed', 'failed', 'conditional', 'not_applicable')),
	CONSTRAINT "external_inspection_records_issuer_present" CHECK (length(btrim("external_inspection_records"."issuer_name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "external_inspection_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_request_fk" FOREIGN KEY ("tenant_id","project_id","request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inspection_records" ADD CONSTRAINT "external_inspection_records_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_inspection_records_list_idx" ON "external_inspection_records" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "external_inspection_records_request_idx" ON "external_inspection_records" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "external_inspection_records" AS PERMISSIVE FOR ALL TO "pm_app" USING ("external_inspection_records"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "external_inspection_records"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("external_inspection_records"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "external_inspection_records"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "external_inspection_records" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "external_inspection_records_bump_row_version" BEFORE UPDATE ON "external_inspection_records"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "external_inspection_records" TO "pm_app";
--> statement-breakpoint
-- The number, the kind and the recording company never change.
GRANT UPDATE ("issuer_name", "reference_no", "issued_on", "outcome", "request_id", "wbs_node_id", "location_node_id", "handover_prerequisite", "updated_by", "updated_at", "row_version") ON "external_inspection_records" TO "pm_app";
