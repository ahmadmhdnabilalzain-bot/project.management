-- The evidence of a signature on a GRT record (signatures design section 10, M03-3a): the
-- challenge, what was signed, the sealed event and which event replaced which. Every row names its
-- record and is visible to the companies holding it. Data: new empty tables only.
-- Rollback/restore: while the tables are empty, DROP TABLE grt_signature_supersession,
-- grt_signature_event, grt_signed_subject, grt_signature_challenge and DROP FUNCTION
-- signature_refuse_change and signature_consume_once. Once a signature exists, restore the pre-migration backup.

CREATE TABLE "grt_signature_challenge" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"sid_hash" text NOT NULL,
	"expected_version" bigint NOT NULL,
	"subject_sha256" text NOT NULL,
	"context" jsonb NOT NULL,
	"intent_code" text NOT NULL,
	"intent_version" integer NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"consumed_at" timestamp (3) with time zone,
	"consumed_by_event_id" uuid,
	CONSTRAINT "grt_signature_challenge_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_challenge_digest" CHECK ("grt_signature_challenge"."subject_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_signature_challenge_consumed" CHECK (("grt_signature_challenge"."consumed_at" is null) = ("grt_signature_challenge"."consumed_by_event_id" is null))
);
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_signature_event" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"level" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"signer_user_id" uuid NOT NULL,
	"signer_org_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"acting_for_user_id" uuid,
	"idp_issuer" text NOT NULL,
	"idp_sub" text NOT NULL,
	"intent_code" text NOT NULL,
	"intent_version" integer NOT NULL,
	"statement_json" "bytea" NOT NULL,
	"statement_sha256" text NOT NULL,
	"signed_at" timestamp (3) with time zone NOT NULL,
	"auth_time" timestamp (3) with time zone NOT NULL,
	"acr" text NOT NULL,
	"issuer_class" text NOT NULL,
	"stepup_ref" text,
	"channel" text NOT NULL,
	"app_version" text,
	"ua_class" text NOT NULL,
	"ip_trunc" text,
	"ip_enc" "bytea",
	"install_id_hmac" text,
	"sid_hash" text NOT NULL,
	"device_time" timestamp (3) with time zone,
	"geo_enc" "bytea",
	"signer_snapshot_enc" "bytea" NOT NULL,
	"mark_kind" text NOT NULL,
	"mark_sha256" text,
	"prev_evidence_sha256" text,
	"evidence_sha256" text NOT NULL,
	"seal_kid" text NOT NULL,
	"seal_signature" "bytea" NOT NULL,
	"challenge_id" uuid NOT NULL,
	"columns_hmac" jsonb NOT NULL,
	CONSTRAINT "grt_signature_event_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_event_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "grt_signature_event_evidence_uq" UNIQUE("tenant_id","record_type","record_id","evidence_sha256"),
	CONSTRAINT "grt_signature_event_chain_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","record_type","record_id","prev_evidence_sha256"),
	CONSTRAINT "grt_signature_event_challenge_uq" UNIQUE("tenant_id","challenge_id"),
	CONSTRAINT "grt_signature_event_not_own_previous" CHECK ("grt_signature_event"."prev_evidence_sha256" <> "grt_signature_event"."evidence_sha256"),
	CONSTRAINT "grt_signature_event_kind" CHECK ("grt_signature_event"."kind" in ('signature', 'acknowledgement', 'stamp_application')),
	CONSTRAINT "grt_signature_event_level" CHECK ("grt_signature_event"."level" = 'basic'),
	CONSTRAINT "grt_signature_event_acr" CHECK ("grt_signature_event"."acr" in ('pm-password', 'pm-mfa')),
	CONSTRAINT "grt_signature_event_issuer" CHECK ("grt_signature_event"."issuer_class" = 'platform'),
	CONSTRAINT "grt_signature_event_channel" CHECK ("grt_signature_event"."channel" in ('web_bff', 'mobile_bearer')),
	CONSTRAINT "grt_signature_event_mark" CHECK ("grt_signature_event"."mark_kind" in ('drawn', 'typed', 'none')),
	CONSTRAINT "grt_signature_event_statement_digest" CHECK ("grt_signature_event"."statement_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_signature_event_evidence_digest" CHECK ("grt_signature_event"."evidence_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_signature_supersession" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"superseded_by_event_id" uuid NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_signature_supersession_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_supersession_once_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "grt_signature_supersession_not_itself" CHECK ("grt_signature_supersession"."signature_event_id" <> "grt_signature_supersession"."superseded_by_event_id")
);
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_signed_subject" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"record_version" bigint NOT NULL,
	"snapshot_schema_version" integer NOT NULL,
	"snapshot" "bytea" NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"attachment_manifest" jsonb NOT NULL,
	CONSTRAINT "grt_signed_subject_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signed_subject_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "grt_signed_subject_digest" CHECK ("grt_signed_subject"."snapshot_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ADD CONSTRAINT "grt_signature_challenge_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ADD CONSTRAINT "grt_signature_challenge_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_event" ADD CONSTRAINT "grt_signature_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_event" ADD CONSTRAINT "grt_signature_event_subject_fk" FOREIGN KEY ("tenant_id","project_id","subject_id","record_type","record_id") REFERENCES "public"."grt_signed_subject"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_event" ADD CONSTRAINT "grt_signature_event_previous_fk" FOREIGN KEY ("tenant_id","record_type","record_id","prev_evidence_sha256") REFERENCES "public"."grt_signature_event"("tenant_id","record_type","record_id","evidence_sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_event" ADD CONSTRAINT "grt_signature_event_seal_key_fk" FOREIGN KEY ("tenant_id","seal_kid") REFERENCES "public"."signature_key"("tenant_id","kid") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_event" ADD CONSTRAINT "grt_signature_event_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ADD CONSTRAINT "grt_signature_supersession_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ADD CONSTRAINT "grt_signature_supersession_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."grt_signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ADD CONSTRAINT "grt_signature_supersession_replacement_fk" FOREIGN KEY ("tenant_id","project_id","superseded_by_event_id","record_type","record_id") REFERENCES "public"."grt_signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ADD CONSTRAINT "grt_signature_supersession_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ADD CONSTRAINT "grt_signed_subject_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ADD CONSTRAINT "grt_signed_subject_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grt_signature_challenge_expiry_idx" ON "grt_signature_challenge" USING btree ("tenant_id","expires_at");--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "grt_signature_challenge" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("grt_signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_company_select" ON "grt_signature_challenge" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("grt_signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_company_update" ON "grt_signature_challenge" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("grt_signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signature_challenge" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signature_challenge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_challenge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signature_challenge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_challenge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signature_challenge" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_challenge"."tenant_id" and g.record_type = "grt_signature_challenge"."record_type" and g.record_id = "grt_signature_challenge"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_challenge"."tenant_id" and g.record_type = "grt_signature_challenge"."record_type" and g.record_id = "grt_signature_challenge"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signature_challenge" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signature_challenge" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signature_challenge" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "grt_signature_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("grt_signature_event"."signer_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signature_event" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signature_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signature_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signature_event" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_event"."tenant_id" and g.record_type = "grt_signature_event"."record_type" and g.record_id = "grt_signature_event"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_event"."tenant_id" and g.record_type = "grt_signature_event"."record_type" and g.record_id = "grt_signature_event"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signature_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signature_event" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signature_event" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "grt_signature_supersession" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from grt_signature_event e where e.tenant_id = "grt_signature_supersession"."tenant_id" and e.id = "grt_signature_supersession"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) and exists (select 1 from grt_signature_event e where e.tenant_id = "grt_signature_supersession"."tenant_id" and e.id = "grt_signature_supersession"."superseded_by_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signature_supersession" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signature_supersession"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_supersession"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signature_supersession"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signature_supersession"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signature_supersession" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_supersession"."tenant_id" and g.record_type = "grt_signature_supersession"."record_type" and g.record_id = "grt_signature_supersession"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signature_supersession"."tenant_id" and g.record_type = "grt_signature_supersession"."record_type" and g.record_id = "grt_signature_supersession"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signature_supersession" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signature_supersession" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signature_supersession" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_signed_subject" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_signed_subject"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signed_subject"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_signed_subject"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_signed_subject"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_signed_subject" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signed_subject"."tenant_id" and g.record_type = "grt_signed_subject"."record_type" and g.record_id = "grt_signed_subject"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_signed_subject"."tenant_id" and g.record_type = "grt_signed_subject"."record_type" and g.record_id = "grt_signed_subject"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_signed_subject" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_signed_subject" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_signed_subject" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_event" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- pm_app: a challenge is made and consumed once; evidence is only written and read.
GRANT SELECT, INSERT ON "grt_signature_challenge", "grt_signed_subject", "grt_signature_event", "grt_signature_supersession" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("consumed_at", "consumed_by_event_id") ON "grt_signature_challenge" TO "pm_app";
--> statement-breakpoint
-- Append-only: not even the table owner changes or removes evidence.
CREATE FUNCTION "signature_refuse_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
		USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signed_subject_append_only" BEFORE UPDATE OR DELETE ON "grt_signed_subject" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signed_subject_no_truncate" BEFORE TRUNCATE ON "grt_signed_subject" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ALWAYS TRIGGER "grt_signed_subject_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ALWAYS TRIGGER "grt_signed_subject_no_truncate";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_no_truncate" BEFORE TRUNCATE ON "grt_signature_event" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_no_truncate";
--> statement-breakpoint
CREATE TRIGGER "grt_signature_supersession_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_supersession" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_supersession_no_truncate" BEFORE TRUNCATE ON "grt_signature_supersession" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ALWAYS TRIGGER "grt_signature_supersession_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ALWAYS TRIGGER "grt_signature_supersession_no_truncate";
--> statement-breakpoint
-- A consumed challenge stays consumed, for every role.
CREATE FUNCTION "signature_consume_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'The challenge is already consumed'
		USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_challenge_consumed_once';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_challenge_consume_once" BEFORE UPDATE ON "grt_signature_challenge" FOR EACH ROW WHEN (OLD."consumed_at" IS NOT NULL) EXECUTE FUNCTION "signature_consume_once"();
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ENABLE ALWAYS TRIGGER "grt_signature_challenge_consume_once";
