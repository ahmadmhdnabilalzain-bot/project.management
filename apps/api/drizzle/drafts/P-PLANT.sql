CREATE TABLE "plant_asset_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"from_node_id" uuid,
	"to_node_id" uuid NOT NULL,
	"moved_at" timestamp with time zone NOT NULL,
	"moved_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plant_asset_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plant_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"ownership" text NOT NULL,
	"category" text NOT NULL,
	"make_model" text NOT NULL,
	"serial_no" text,
	"plate_no" text,
	"year_of_manufacture" integer,
	"capacity_value" numeric(12, 3),
	"capacity_unit" text,
	"owner_org_id" uuid NOT NULL,
	"supplier_org_id" uuid,
	"user_org_id" uuid NOT NULL,
	"recorded_org_id" uuid NOT NULL,
	"location_node_id" uuid,
	"on_site_from" date,
	"expected_release_on" date,
	"cert_required" boolean NOT NULL,
	"demobilised_on" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plant_assets_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "plant_assets_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "plant_assets_ownership_valid" CHECK ("plant_assets"."ownership" in ('owned', 'hired')),
	CONSTRAINT "plant_assets_category_valid" CHECK ("plant_assets"."category" in ('tower_crane', 'mobile_crane', 'crawler_crane', 'hoist', 'mewp', 'forklift', 'excavator', 'loader', 'truck', 'pressure_vessel', 'scaffold', 'generator', 'vehicle', 'other')),
	CONSTRAINT "plant_assets_make_model_present" CHECK (btrim("plant_assets"."make_model") <> ''),
	CONSTRAINT "plant_assets_supplier_of_hired" CHECK (("plant_assets"."ownership" = 'hired') = ("plant_assets"."supplier_org_id" is not null)),
	CONSTRAINT "plant_assets_serial_of_certified" CHECK (not "plant_assets"."cert_required" or coalesce(btrim("plant_assets"."serial_no"), '') <> ''),
	CONSTRAINT "plant_assets_capacity_paired" CHECK (("plant_assets"."capacity_value" is null) = ("plant_assets"."capacity_unit" is null)),
	CONSTRAINT "plant_assets_capacity_positive" CHECK ("plant_assets"."capacity_value" > 0),
	CONSTRAINT "plant_assets_capacity_unit_valid" CHECK ("plant_assets"."capacity_unit" in ('kg', 't', 'm3', 'kw', 'm'))
);
--> statement-breakpoint
ALTER TABLE "plant_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plant_certificates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"certificate_type" text NOT NULL,
	"issuing_body" text NOT NULL,
	"accreditation_ref" text,
	"certificate_no" text NOT NULL,
	"serial_no_on_certificate" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"status" text DEFAULT 'pending_verification' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_org_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"rejection_reason" text,
	"verified_file_ids" uuid[],
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plant_certificates_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "plant_certificates_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "plant_certificates_type_valid" CHECK ("plant_certificates"."certificate_type" in ('third_party_examination', 'load_test', 'rigging_examination', 'scaffold_inspection', 'pressure_vessel', 'registration', 'insurance')),
	CONSTRAINT "plant_certificates_status_valid" CHECK ("plant_certificates"."status" in ('pending_verification', 'verified', 'rejected', 'superseded')),
	CONSTRAINT "plant_certificates_dates_ordered" CHECK ("plant_certificates"."valid_to" > "plant_certificates"."valid_from"),
	CONSTRAINT "plant_certificates_decided_whole" CHECK (("plant_certificates"."status" = 'pending_verification') = ("plant_certificates"."decided_at" is null) and ("plant_certificates"."decided_at" is null) = ("plant_certificates"."decided_by" is null)),
	CONSTRAINT "plant_certificates_not_self_verified" CHECK ("plant_certificates"."status" <> 'verified' or "plant_certificates"."decided_by" <> "plant_certificates"."recorded_by"),
	CONSTRAINT "plant_certificates_rejection_reason" CHECK (("plant_certificates"."status" = 'rejected') = ("plant_certificates"."rejection_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "plant_certificates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plant_asset_moves" ADD CONSTRAINT "plant_asset_moves_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_asset_moves" ADD CONSTRAINT "plant_asset_moves_asset_fk" FOREIGN KEY ("tenant_id","project_id","asset_id") REFERENCES "public"."plant_assets"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_asset_moves" ADD CONSTRAINT "plant_asset_moves_from_fk" FOREIGN KEY ("tenant_id","project_id","from_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_asset_moves" ADD CONSTRAINT "plant_asset_moves_to_fk" FOREIGN KEY ("tenant_id","project_id","to_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_supplier_fk" FOREIGN KEY ("tenant_id","supplier_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_user_fk" FOREIGN KEY ("tenant_id","user_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_assets" ADD CONSTRAINT "plant_assets_recorder_fk" FOREIGN KEY ("tenant_id","recorded_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_certificates" ADD CONSTRAINT "plant_certificates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_certificates" ADD CONSTRAINT "plant_certificates_asset_fk" FOREIGN KEY ("tenant_id","project_id","asset_id") REFERENCES "public"."plant_assets"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_certificates" ADD CONSTRAINT "plant_certificates_company_fk" FOREIGN KEY ("tenant_id","recorded_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plant_asset_moves_asset_idx" ON "plant_asset_moves" USING btree ("tenant_id","project_id","asset_id");--> statement-breakpoint
CREATE INDEX "plant_asset_moves_from_idx" ON "plant_asset_moves" USING btree ("tenant_id","project_id","from_node_id");--> statement-breakpoint
CREATE INDEX "plant_asset_moves_to_idx" ON "plant_asset_moves" USING btree ("tenant_id","project_id","to_node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_assets_serial_live_uq" ON "plant_assets" USING btree ("tenant_id","project_id","owner_org_id","serial_no") WHERE "plant_assets"."serial_no" is not null and "plant_assets"."demobilised_on" is null;--> statement-breakpoint
CREATE INDEX "plant_assets_category_idx" ON "plant_assets" USING btree ("tenant_id","project_id","category");--> statement-breakpoint
CREATE INDEX "plant_assets_user_idx" ON "plant_assets" USING btree ("tenant_id","project_id","user_org_id");--> statement-breakpoint
CREATE INDEX "plant_assets_location_idx" ON "plant_assets" USING btree ("tenant_id","project_id","location_node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_certificates_number_live_uq" ON "plant_certificates" USING btree ("tenant_id","project_id","asset_id","certificate_type","certificate_no") WHERE "plant_certificates"."status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "plant_certificates_asset_idx" ON "plant_certificates" USING btree ("tenant_id","project_id","asset_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "plant_asset_moves" AS PERMISSIVE FOR ALL TO "pm_app" USING ("plant_asset_moves"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_asset_moves"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("plant_asset_moves"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_asset_moves"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "plant_asset_moves" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "plant_asset_moves" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "plant_asset_moves" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "plant_assets" AS PERMISSIVE FOR ALL TO "pm_app" USING ("plant_assets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_assets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("plant_assets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_assets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "plant_assets" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "plant_assets" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "plant_assets" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "plant_certificates" AS PERMISSIVE FOR ALL TO "pm_app" USING ("plant_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("plant_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "plant_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "plant_certificates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "plant_certificates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "plant_certificates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
-- Rollback: drop plant_certificates, plant_asset_moves and plant_assets, in that order. Nothing
-- else refers to them.
CREATE TRIGGER "plant_assets_bump_row_version" BEFORE UPDATE ON "plant_assets"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "plant_certificates_bump_row_version" BEFORE UPDATE ON "plant_certificates"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "plant_asset_moves" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plant_assets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plant_certificates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Nothing is deleted. A move is history. Of a certificate only its decision is written after it is
-- recorded; of a machine, its owner, category, ownership, recording company and certificate requirement never
-- change.
GRANT SELECT, INSERT ON "plant_asset_moves", "plant_assets", "plant_certificates" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("make_model", "serial_no", "plate_no", "year_of_manufacture", "capacity_value", "capacity_unit", "user_org_id", "location_node_id", "on_site_from", "expected_release_on", "demobilised_on", "updated_by", "updated_at") ON "plant_assets" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "decided_by", "decided_at", "rejection_reason", "verified_file_ids") ON "plant_certificates" TO "pm_app";
