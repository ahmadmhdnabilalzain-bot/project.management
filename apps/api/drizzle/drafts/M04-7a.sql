-- M04-7a: frozen progress reports (design live-progress-report.md §5). Rollback: the release before
-- this one does not read these tables, so they stay; dropping them loses the sealed reports.
CREATE TABLE "progress_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" text NOT NULL,
	"profile_key" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"revision_no" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'Frozen' NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "progress_report_period_uq" UNIQUE("tenant_id","project_id","profile_key","period_start","period_end","revision_no"),
	CONSTRAINT "progress_report_profile" CHECK ("progress_report"."profile_key" in ('generic.developer_monthly', 'dxb.dm.periodic_inspection')),
	CONSTRAINT "progress_report_state" CHECK ("progress_report"."state" in ('Frozen')),
	CONSTRAINT "progress_report_period" CHECK ("progress_report"."period_start" <= "progress_report"."period_end")
);
--> statement-breakpoint
ALTER TABLE "progress_report" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "progress_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"data_date" date NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"snapshot_hash" text NOT NULL,
	"weight_set_version" integer NOT NULL,
	"baseline_version" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_txid" bigint DEFAULT txid_current() NOT NULL,
	CONSTRAINT "progress_snapshot_hash" CHECK ("progress_snapshot"."snapshot_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "progress_snapshot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "progress_snapshot_node" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"parent_id" uuid,
	"path" text NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"weight_bp" integer,
	"nano" bigint,
	"method" text,
	"responsible_org_id" uuid,
	"planned_bp" integer,
	"claimed_bp" integer,
	"certified_bp" integer,
	CONSTRAINT "progress_snapshot_node_pk" PRIMARY KEY("snapshot_id","wbs_node_id")
);
--> statement-breakpoint
ALTER TABLE "progress_snapshot_node" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "progress_snapshot_point" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"scope_node_id" uuid NOT NULL,
	"week_ending" date NOT NULL,
	"planned_bp" integer,
	"claimed_bp" integer,
	"certified_bp" integer,
	CONSTRAINT "progress_snapshot_point_pk" PRIMARY KEY("snapshot_id","scope_node_id","week_ending")
);
--> statement-breakpoint
ALTER TABLE "progress_snapshot_point" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "progress_snapshot_section" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"section_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "progress_snapshot_section_pk" PRIMARY KEY("snapshot_id","section_key"),
	CONSTRAINT "progress_snapshot_section_size" CHECK (pg_column_size("progress_snapshot_section"."payload") <= 2097152)
);
--> statement-breakpoint
ALTER TABLE "progress_snapshot_section" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "progress_snapshot_scope_uq" ON "progress_snapshot" USING btree ("tenant_id","project_id","id");--> statement-breakpoint
ALTER TABLE "progress_report" ADD CONSTRAINT "progress_report_snapshot_fk" FOREIGN KEY ("tenant_id","project_id","snapshot_id") REFERENCES "public"."progress_snapshot"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_snapshot" ADD CONSTRAINT "progress_snapshot_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_snapshot_node" ADD CONSTRAINT "progress_snapshot_node_snapshot_fk" FOREIGN KEY ("tenant_id","project_id","snapshot_id") REFERENCES "public"."progress_snapshot"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_snapshot_point" ADD CONSTRAINT "progress_snapshot_point_snapshot_fk" FOREIGN KEY ("tenant_id","project_id","snapshot_id") REFERENCES "public"."progress_snapshot"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_snapshot_section" ADD CONSTRAINT "progress_snapshot_section_snapshot_fk" FOREIGN KEY ("tenant_id","project_id","snapshot_id") REFERENCES "public"."progress_snapshot"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "progress_report_number_uq" ON "progress_report" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_report" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_report"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_report"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_report"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_report"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_snapshot" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_snapshot"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_snapshot"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_snapshot_node" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_snapshot_node"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_node"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_snapshot_node"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_node"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_snapshot_point" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_snapshot_point"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_point"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_snapshot_point"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_point"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_snapshot_section" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_snapshot_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_snapshot_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_snapshot_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "progress_report" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "progress_snapshot" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "progress_snapshot_node" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "progress_snapshot_point" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "progress_snapshot_section" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "progress_report", "progress_snapshot", "progress_snapshot_node",
  "progress_snapshot_point", "progress_snapshot_section" TO "pm_app";--> statement-breakpoint
-- A sealed row never changes, for any role (design §5.4).
CREATE FUNCTION "progress_snapshot_refuse_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% of % is refused: a progress snapshot is sealed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_sealed" BEFORE UPDATE OR DELETE ON "progress_snapshot"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_node_sealed" BEFORE UPDATE OR DELETE ON "progress_snapshot_node"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_point_sealed" BEFORE UPDATE OR DELETE ON "progress_snapshot_point"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_section_sealed" BEFORE UPDATE OR DELETE ON "progress_snapshot_section"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_kept" BEFORE TRUNCATE ON "progress_snapshot"
  FOR EACH STATEMENT EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_node_kept" BEFORE TRUNCATE ON "progress_snapshot_node"
  FOR EACH STATEMENT EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_point_kept" BEFORE TRUNCATE ON "progress_snapshot_point"
  FOR EACH STATEMENT EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_section_kept" BEFORE TRUNCATE ON "progress_snapshot_section"
  FOR EACH STATEMENT EXECUTE FUNCTION "progress_snapshot_refuse_change"();--> statement-breakpoint
-- The mark below is the database's to set: a writer that chose it could open another
-- transaction's way to add rows after the commit.
CREATE FUNCTION "progress_snapshot_mark_writer"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.created_txid := txid_current();
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_writer" BEFORE INSERT ON "progress_snapshot"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_mark_writer"();--> statement-breakpoint
-- Nothing is added to a snapshot once the freeze that wrote it has committed.
CREATE FUNCTION "progress_snapshot_refuse_addition"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM progress_snapshot s
                  WHERE s.id = NEW.snapshot_id AND s.created_txid = txid_current()) THEN
    RAISE EXCEPTION 'INSERT into % is refused: a progress snapshot is sealed', TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_node_complete" BEFORE INSERT ON "progress_snapshot_node"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_addition"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_point_complete" BEFORE INSERT ON "progress_snapshot_point"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_addition"();--> statement-breakpoint
CREATE TRIGGER "progress_snapshot_section_complete" BEFORE INSERT ON "progress_snapshot_section"
  FOR EACH ROW EXECUTE FUNCTION "progress_snapshot_refuse_addition"();
