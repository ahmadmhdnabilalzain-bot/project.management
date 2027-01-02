-- Revocation of a signature (design 6 and 10): the sealed revocation, and the first person's request
-- where two are needed, each in the class of the signed record. Append-only. Named to run after
-- P-SIGNWSH, whose tables it builds on.
-- Rollback/restore: while the four tables are empty, drop them.
CREATE TABLE "grt_signature_revocation" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"revoked_by" uuid NOT NULL,
	"revoked_by_org_id" uuid NOT NULL,
	"second_approver_id" uuid,
	"revoked_at" timestamp (3) with time zone NOT NULL,
	"statement_json" "bytea" NOT NULL,
	"evidence_sha256" text NOT NULL,
	"seal_kid" text NOT NULL,
	"seal_signature" "bytea" NOT NULL,
	CONSTRAINT "grt_signature_revocation_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_revocation_once_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "grt_signature_revocation_reason" CHECK ("grt_signature_revocation"."reason_code" in ('signed_in_error', 'account_compromised', 'authority_withdrawn', 'fraud_suspected')),
	CONSTRAINT "grt_signature_revocation_two_people" CHECK ("grt_signature_revocation"."second_approver_id" <> "grt_signature_revocation"."revoked_by"),
	CONSTRAINT "grt_signature_revocation_second_person" CHECK ("grt_signature_revocation"."record_type" in ('submittal', 'form_submission') or "grt_signature_revocation"."second_approver_id" is not null),
	CONSTRAINT "grt_signature_revocation_digest" CHECK(encode(sha256("grt_signature_revocation"."statement_json"), 'hex') = "grt_signature_revocation"."evidence_sha256"),
	CONSTRAINT "grt_signature_revocation_seal" CHECK (octet_length("grt_signature_revocation"."seal_signature") = 64)
);
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_signature_revocation_request" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_by_org_id" uuid NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_signature_revocation_request_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_revocation_request_once_uq" UNIQUE("tenant_id","signature_event_id","reason_code","requested_by"),
	CONSTRAINT "grt_signature_revocation_request_reason" CHECK ("grt_signature_revocation_request"."reason_code" in ('signed_in_error', 'account_compromised', 'authority_withdrawn', 'fraud_suspected'))
);
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signature_revocation" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"revoked_by" uuid NOT NULL,
	"revoked_by_org_id" uuid NOT NULL,
	"second_approver_id" uuid,
	"revoked_at" timestamp (3) with time zone NOT NULL,
	"statement_json" "bytea" NOT NULL,
	"evidence_sha256" text NOT NULL,
	"seal_kid" text NOT NULL,
	"seal_signature" "bytea" NOT NULL,
	CONSTRAINT "signature_revocation_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_revocation_once_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "signature_revocation_reason" CHECK ("signature_revocation"."reason_code" in ('signed_in_error', 'account_compromised', 'authority_withdrawn', 'fraud_suspected')),
	CONSTRAINT "signature_revocation_two_people" CHECK ("signature_revocation"."second_approver_id" <> "signature_revocation"."revoked_by"),
	CONSTRAINT "signature_revocation_second_person" CHECK ("signature_revocation"."record_type" in ('submittal', 'form_submission') or "signature_revocation"."second_approver_id" is not null),
	CONSTRAINT "signature_revocation_digest" CHECK(encode(sha256("signature_revocation"."statement_json"), 'hex') = "signature_revocation"."evidence_sha256"),
	CONSTRAINT "signature_revocation_seal" CHECK (octet_length("signature_revocation"."seal_signature") = 64)
);
--> statement-breakpoint
ALTER TABLE "signature_revocation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signature_revocation_request" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_by_org_id" uuid NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signature_revocation_request_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_revocation_request_once_uq" UNIQUE("tenant_id","signature_event_id","reason_code","requested_by"),
	CONSTRAINT "signature_revocation_request_reason" CHECK ("signature_revocation_request"."reason_code" in ('signed_in_error', 'account_compromised', 'authority_withdrawn', 'fraud_suspected'))
);
--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ADD CONSTRAINT "grt_signature_revocation_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ADD CONSTRAINT "grt_signature_revocation_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."grt_signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ADD CONSTRAINT "grt_signature_revocation_seal_key_fk" FOREIGN KEY ("tenant_id","seal_kid") REFERENCES "public"."signature_key"("tenant_id","kid") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ADD CONSTRAINT "grt_signature_revocation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ADD CONSTRAINT "grt_signature_revocation_request_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ADD CONSTRAINT "grt_signature_revocation_request_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."grt_signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ADD CONSTRAINT "grt_signature_revocation_request_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation" ADD CONSTRAINT "signature_revocation_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation" ADD CONSTRAINT "signature_revocation_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation" ADD CONSTRAINT "signature_revocation_seal_key_fk" FOREIGN KEY ("tenant_id","seal_kid") REFERENCES "public"."signature_key"("tenant_id","kid") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation" ADD CONSTRAINT "signature_revocation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ADD CONSTRAINT "signature_revocation_request_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ADD CONSTRAINT "signature_revocation_request_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ADD CONSTRAINT "signature_revocation_request_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "grt_signature_revocation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("grt_signature_revocation"."revoked_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from grt_signature_event e where e.tenant_id = "grt_signature_revocation"."tenant_id" and e.id = "grt_signature_revocation"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and e.signer_user_id is distinct from "grt_signature_revocation"."revoked_by" and e.signer_user_id is distinct from "grt_signature_revocation"."second_approver_id"));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signature_revocation" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signature_revocation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_revocation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signature_revocation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_revocation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signature_revocation" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_revocation"."tenant_id" and g.record_type = "grt_signature_revocation"."record_type" and g.record_id = "grt_signature_revocation"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_revocation"."tenant_id" and g.record_type = "grt_signature_revocation"."record_type" and g.record_id = "grt_signature_revocation"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signature_revocation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signature_revocation" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signature_revocation" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "grt_signature_revocation_request" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("grt_signature_revocation_request"."requested_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from grt_signature_event e where e.tenant_id = "grt_signature_revocation_request"."tenant_id" and e.id = "grt_signature_revocation_request"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and e.signer_user_id is distinct from "grt_signature_revocation_request"."requested_by"));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signature_revocation_request" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signature_revocation_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_revocation_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signature_revocation_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_revocation_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signature_revocation_request" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_revocation_request"."tenant_id" and g.record_type = "grt_signature_revocation_request"."record_type" and g.record_id = "grt_signature_revocation_request"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_revocation_request"."tenant_id" and g.record_type = "grt_signature_revocation_request"."record_type" and g.record_id = "grt_signature_revocation_request"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signature_revocation_request" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signature_revocation_request" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signature_revocation_request" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "signature_revocation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("signature_revocation"."revoked_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from signature_event e where e.tenant_id = "signature_revocation"."tenant_id" and e.id = "signature_revocation"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and e.signer_user_id is distinct from "signature_revocation"."revoked_by" and e.signer_user_id is distinct from "signature_revocation"."second_approver_id"));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signature_revocation" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_revocation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_revocation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signature_revocation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_revocation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signature_revocation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signature_revocation" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "signature_revocation_request" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("signature_revocation_request"."requested_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from signature_event e where e.tenant_id = "signature_revocation_request"."tenant_id" and e.id = "signature_revocation_request"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and e.signer_user_id is distinct from "signature_revocation_request"."requested_by"));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signature_revocation_request" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_revocation_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_revocation_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signature_revocation_request"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_revocation_request"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signature_revocation_request" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signature_revocation_request" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "signature_revocation_request" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signature_revocation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "signature_revocation_request", "signature_revocation", "grt_signature_revocation_request", "grt_signature_revocation" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "signature_revocation_request_append_only" BEFORE UPDATE OR DELETE ON "signature_revocation_request" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ENABLE ALWAYS TRIGGER "signature_revocation_request_append_only";
--> statement-breakpoint
CREATE TRIGGER "signature_revocation_request_no_truncate" BEFORE TRUNCATE ON "signature_revocation_request" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "signature_revocation_request" ENABLE ALWAYS TRIGGER "signature_revocation_request_no_truncate";
--> statement-breakpoint
CREATE TRIGGER "signature_revocation_append_only" BEFORE UPDATE OR DELETE ON "signature_revocation" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "signature_revocation" ENABLE ALWAYS TRIGGER "signature_revocation_append_only";
--> statement-breakpoint
CREATE TRIGGER "signature_revocation_no_truncate" BEFORE TRUNCATE ON "signature_revocation" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "signature_revocation" ENABLE ALWAYS TRIGGER "signature_revocation_no_truncate";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_revocation_request_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_revocation_request" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ENABLE ALWAYS TRIGGER "grt_signature_revocation_request_append_only";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_revocation_request_no_truncate" BEFORE TRUNCATE ON "grt_signature_revocation_request" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation_request" ENABLE ALWAYS TRIGGER "grt_signature_revocation_request_no_truncate";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_revocation_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_revocation" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ENABLE ALWAYS TRIGGER "grt_signature_revocation_append_only";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_revocation_no_truncate" BEFORE TRUNCATE ON "grt_signature_revocation" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_revocation" ENABLE ALWAYS TRIGGER "grt_signature_revocation_no_truncate";
--> statement-breakpoint
-- Who sent a record or held a step of it, for the notice that a signature was revoked (RULINGS §3,
-- R10), like `workflow_step_assignees`: it takes the record alone, reads tenant and project from the
-- transaction's settings and returns ids only. The `con_` tables are left out: no signable record is
-- kept there (`RecordClass` has no such value).
-- Restore: DROP FUNCTION "workflow_record_participants"(text, uuid); REVOKE SELECT ("record_type",
-- "record_id") on both instance tables from "pm_workflow_definer".
GRANT SELECT ("record_type", "record_id") ON "workflow_instance", "grt_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
CREATE FUNCTION "workflow_record_participants"(p_record_type text, p_record_id uuid)
  RETURNS TABLE (user_id uuid, organisation_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT w.owner_user_id, w.owner_org_id
    FROM public.work_item w
   WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
     AND w.record_type = p_record_type AND w.record_id = p_record_id
  UNION
  SELECT s.submitter::uuid, i.submitter_organisation_id
    FROM (
      SELECT w.submitter_ids, w.submitter_organisation_id
        FROM public.workflow_instance w
       WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
         AND w.record_type = p_record_type AND w.record_id = p_record_id
      UNION ALL
      SELECT g.submitter_ids, g.submitter_organisation_id
        FROM public.grt_workflow_instance g
       WHERE g.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         AND g.project_id = nullif(current_setting('app.project_id', true), '')::uuid
         AND g.record_type = p_record_type AND g.record_id = p_record_id
    ) i
   CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(i.submitter_ids) AS s(submitter)
   ORDER BY 1
$$;--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_record_participants"(text, uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_record_participants"(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_record_participants"(text, uuid) TO "pm_app";
