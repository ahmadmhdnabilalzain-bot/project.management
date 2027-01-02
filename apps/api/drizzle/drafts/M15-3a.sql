-- M15-3a: the taking-over certificate of the whole of the works and its schedule of outstanding
-- items. Rollback: drop the three tables and the function "toc_keep_final".
CREATE TABLE "toc" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text NOT NULL,
	"issuer_kind" text,
	"issuer_org_id" uuid,
	"consultant_org_id" uuid,
	"round_no" integer DEFAULT 0 NOT NULL,
	"requested_at" timestamp with time zone,
	"requester_org_id" uuid NOT NULL,
	"completion_date" date,
	"completion_corrected_at" timestamp with time zone,
	"conditions" text,
	"certified_by" uuid,
	"certified_org_id" uuid,
	"certified_at" timestamp with time zone,
	"signature_event_id" uuid,
	"review_instance_id" uuid,
	"review_cycle" integer,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toc_scope_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "toc_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "toc_status_valid" CHECK ("toc"."status" in ('draft', 'requested', 'under_inspection', 'recommended', 'certified', 'refused', 'withdrawn')),
	CONSTRAINT "toc_issuer_kind_valid" CHECK ("toc"."issuer_kind" in ('engineer', 'employer')),
	CONSTRAINT "toc_certified_whole" CHECK ("toc"."status" <> 'certified' or ("toc"."completion_date" is not null and "toc"."certified_at" is not null and "toc"."certified_by" is not null and "toc"."certified_org_id" is not null))
);--> statement-breakpoint
CREATE TABLE "toc_outstanding_item" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"toc_id" uuid NOT NULL,
	"round_no" integer NOT NULL,
	"snapshot_no" integer NOT NULL,
	"record_id" uuid NOT NULL,
	"record_ref" text NOT NULL,
	"status_at_snapshot" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	CONSTRAINT "toc_outstanding_item_pk" PRIMARY KEY("tenant_id","toc_id","round_no","snapshot_no","record_id"),
	CONSTRAINT "toc_outstanding_item_snapshot_valid" CHECK ("toc_outstanding_item"."snapshot_no" in (1, 2))
);--> statement-breakpoint
ALTER TABLE "toc" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "toc_outstanding_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "toc" ADD CONSTRAINT "toc_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc" ADD CONSTRAINT "toc_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc" ADD CONSTRAINT "toc_requester_fk" FOREIGN KEY ("tenant_id","requester_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc_outstanding_item" ADD CONSTRAINT "toc_outstanding_item_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc_outstanding_item" ADD CONSTRAINT "toc_outstanding_item_toc_fk" FOREIGN KEY ("tenant_id","project_id","toc_id") REFERENCES "public"."toc"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc_outstanding_item" ADD CONSTRAINT "toc_outstanding_item_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "toc_one_open_uq" ON "toc" USING btree ("tenant_id","project_id") WHERE "toc"."status" not in ('certified', 'withdrawn');--> statement-breakpoint
CREATE UNIQUE INDEX "toc_one_certified_uq" ON "toc" USING btree ("tenant_id","project_id") WHERE "toc"."status" = 'certified';--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "toc" AS PERMISSIVE FOR ALL TO "pm_app" USING ("toc"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("toc"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "toc" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "toc" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "toc" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "toc_outstanding_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("toc_outstanding_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_outstanding_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("toc_outstanding_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_outstanding_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "toc_outstanding_item" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "toc_outstanding_item" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "toc_outstanding_item" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "toc" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "toc_outstanding_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "toc" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "issuer_kind", "issuer_org_id", "consultant_org_id", "round_no", "requested_at", "completion_date", "completion_corrected_at", "conditions", "certified_by", "certified_org_id", "certified_at", "signature_event_id", "review_instance_id", "review_cycle", "row_version", "updated_by", "updated_at") ON "toc" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "toc_outstanding_item" TO "pm_app";--> statement-breakpoint
-- A certificate that was signed or withdrawn is history.
CREATE FUNCTION "toc_keep_final"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'a certified or withdrawn certificate is not changed' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "toc_keep_final" BEFORE UPDATE ON "toc"
FOR EACH ROW WHEN (OLD.status IN ('certified', 'withdrawn')) EXECUTE FUNCTION "toc_keep_final"();--> statement-breakpoint
CREATE TABLE "toc_signing_record" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL
);--> statement-breakpoint
ALTER TABLE "toc_signing_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "toc_signing_record" ADD CONSTRAINT "toc_signing_record_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toc_signing_record" ADD CONSTRAINT "toc_signing_record_toc_fk" FOREIGN KEY ("tenant_id","project_id","id") REFERENCES "public"."toc"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "toc_signing_record" AS PERMISSIVE FOR ALL TO "pm_app" USING ("toc_signing_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_signing_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("toc_signing_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_signing_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "toc_signing_record" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("toc_signing_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "toc_signing_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "toc_signing_record"."tenant_id"
        and "record_party_grant"."project_id" = "toc_signing_record"."project_id"
        and "record_party_grant"."record_type" = 'toc'
        and "record_party_grant"."record_id" = "toc_signing_record"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("toc_signing_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_signing_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "toc_signing_record" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("toc_signing_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "toc_signing_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "toc_signing_record" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "toc_signing_record" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "toc_signing_record" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "toc_signing_record" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "toc_signing_record" TO "pm_app";--> statement-breakpoint
SELECT public.grt_declare_table('toc_signing_record'::regclass, 'toc');
