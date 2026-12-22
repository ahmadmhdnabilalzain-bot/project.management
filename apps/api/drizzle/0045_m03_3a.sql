-- The evidence of a signature on a GRT record (signatures design section 10, M03-3a): the
-- challenge, what was signed, the sealed event and which event replaced which, visible to the
-- companies holding the record, and the private detail only the signer's company reads.
-- Data: new empty tables only.
-- Rollback/restore: while the tables are empty, DROP TABLE prv_signature_detail,
-- grt_signature_supersession, grt_signature_event, grt_signed_subject, grt_signature_challenge and
-- DROP FUNCTION signature_refuse_change, signature_stamp_challenge, signature_consume_challenge,
-- signature_require_previous, signature_check_time, signature_require_subject,
-- signature_require_detail,
-- signature_require_snapshot and signature_check_supersession. Once a
-- signature exists, restore the pre-migration backup.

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
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_signature_challenge_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_challenge_digest" CHECK ("grt_signature_challenge"."subject_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_signature_challenge_sid" CHECK ("grt_signature_challenge"."sid_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_signature_challenge_lifetime" CHECK ("grt_signature_challenge"."expires_at" > "grt_signature_challenge"."created_at" and "grt_signature_challenge"."expires_at" <= "grt_signature_challenge"."created_at" + interval '10 minutes'),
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
	"intent_code" text NOT NULL,
	"intent_version" integer NOT NULL,
	"statement_json" "bytea" NOT NULL,
	"statement_sha256" text NOT NULL,
	"envelope_json" "bytea" NOT NULL,
	"signed_at" timestamp (3) with time zone NOT NULL,
	"auth_time" timestamp (3) with time zone NOT NULL,
	"acr" text NOT NULL,
	"step_up_event_id" uuid NOT NULL,
	"mark_kind" text NOT NULL,
	"mark_sha256" text,
	"prev_evidence_sha256" text,
	"evidence_sha256" text NOT NULL,
	"seal_kid" text NOT NULL,
	"seal_signature" "bytea" NOT NULL,
	"challenge_id" uuid NOT NULL,
	CONSTRAINT "grt_signature_event_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signature_event_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "grt_signature_event_evidence_uq" UNIQUE("tenant_id","record_type","record_id","evidence_sha256"),
	CONSTRAINT "grt_signature_event_chain_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","record_type","record_id","prev_evidence_sha256"),
	CONSTRAINT "grt_signature_event_challenge_uq" UNIQUE("tenant_id","challenge_id"),
	CONSTRAINT "grt_signature_event_not_own_previous" CHECK ("grt_signature_event"."prev_evidence_sha256" <> "grt_signature_event"."evidence_sha256"),
	CONSTRAINT "grt_signature_event_kind" CHECK ("grt_signature_event"."kind" in ('signature', 'acknowledgement', 'stamp_application')),
	CONSTRAINT "grt_signature_event_level" CHECK ("grt_signature_event"."level" = 'basic'),
	CONSTRAINT "grt_signature_event_acr" CHECK ("grt_signature_event"."acr" in ('pm-password', 'pm-mfa')),
	CONSTRAINT "grt_signature_event_mark" CHECK ("grt_signature_event"."mark_kind" in ('drawn', 'typed', 'none')),
	CONSTRAINT "grt_signature_event_mark_digest" CHECK (("grt_signature_event"."mark_kind" = 'none') = ("grt_signature_event"."mark_sha256" is null) and "grt_signature_event"."mark_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_signature_event_statement_digest" CHECK (encode(sha256("grt_signature_event"."statement_json"), 'hex') = "grt_signature_event"."statement_sha256"),
	CONSTRAINT "grt_signature_event_evidence_digest" CHECK (encode(sha256("grt_signature_event"."envelope_json"), 'hex') = "grt_signature_event"."evidence_sha256"),
	CONSTRAINT "grt_signature_event_says_tenant_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{tenantId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."tenant_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_project_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{projectId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."project_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_record_type" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{subject,recordType}') is not distinct from coalesce(to_jsonb("grt_signature_event"."record_type"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_record_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{subject,recordId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."record_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_kind" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{kind}') is not distinct from coalesce(to_jsonb("grt_signature_event"."kind"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_level" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{level}') is not distinct from coalesce(to_jsonb("grt_signature_event"."level"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_signer_user_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,userId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."signer_user_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_signer_organisation_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,organisationId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."signer_org_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_role_key" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,roleKey}') is not distinct from coalesce(to_jsonb("grt_signature_event"."role_key"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_acting_for_user_id" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,actingForUserId}') is not distinct from coalesce(to_jsonb("grt_signature_event"."acting_for_user_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_intent_code" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{intent,code}') is not distinct from coalesce(to_jsonb("grt_signature_event"."intent_code"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_intent_version" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{intent,version}') is not distinct from coalesce(to_jsonb("grt_signature_event"."intent_version"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_signed_at" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{signedAt}') is not distinct from to_jsonb(to_char("grt_signature_event"."signed_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
	CONSTRAINT "grt_signature_event_says_mark_kind" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{mark,kind}') is not distinct from coalesce(to_jsonb("grt_signature_event"."mark_kind"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_mark_sha256" CHECK ((convert_from("grt_signature_event"."statement_json", 'UTF8')::jsonb #> '{mark,sha256}') is not distinct from coalesce(to_jsonb("grt_signature_event"."mark_sha256"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_auth_time" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,authTime}') is not distinct from to_jsonb(to_char("grt_signature_event"."auth_time" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
	CONSTRAINT "grt_signature_event_says_acr" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,acr}') is not distinct from coalesce(to_jsonb("grt_signature_event"."acr"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_step_up_event_id" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,stepupRef}') is not distinct from coalesce(to_jsonb("grt_signature_event"."step_up_event_id"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_statement_sha256" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{statementSha256}') is not distinct from coalesce(to_jsonb("grt_signature_event"."statement_sha256"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_previous_evidence_sha256" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{prevEvidenceSha256}') is not distinct from coalesce(to_jsonb("grt_signature_event"."prev_evidence_sha256"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_says_seal_kid" CHECK ((convert_from("grt_signature_event"."envelope_json", 'UTF8')::jsonb #> '{seal,kid}') is not distinct from coalesce(to_jsonb("grt_signature_event"."seal_kid"), 'null'::jsonb)),
	CONSTRAINT "grt_signature_event_seal" CHECK (octet_length("grt_signature_event"."seal_signature") = 64)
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
	"snapshot_sha256" text NOT NULL,
	"attachment_manifest" jsonb NOT NULL,
	CONSTRAINT "grt_signed_subject_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "grt_signed_subject_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "grt_signed_subject_digest" CHECK ("grt_signed_subject"."snapshot_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prv_signature_detail" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"snapshot" "bytea" NOT NULL,
	"channel" text NOT NULL,
	"app_version" text NOT NULL,
	"client_platform_class" text NOT NULL,
	"ua_browser_family" text NOT NULL,
	"ua_os_family" text NOT NULL,
	"sid_hash" text NOT NULL,
	"ip_trunc" text NOT NULL,
	"ip_enc" "bytea" NOT NULL,
	"install_id_hmac" text NOT NULL,
	"device_time" timestamp (3) with time zone NOT NULL,
	"geo_enc" "bytea",
	"signer_snapshot_enc" "bytea" NOT NULL,
	"columns_hmac_key_id" uuid NOT NULL,
	CONSTRAINT "prv_signature_detail_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "prv_signature_detail_event_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "prv_signature_detail_sid" CHECK ("prv_signature_detail"."sid_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "prv_signature_detail_channel" CHECK ("prv_signature_detail"."channel" in ('web_bff', 'mobile_bearer')),
	CONSTRAINT "prv_signature_detail_snapshot_size" CHECK (octet_length("prv_signature_detail"."snapshot") between 1 and 1048576)
);
--> statement-breakpoint
ALTER TABLE "prv_signature_detail" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
ALTER TABLE "prv_signature_detail" ADD CONSTRAINT "prv_signature_detail_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prv_signature_detail" ADD CONSTRAINT "prv_signature_detail_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."grt_signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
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
CREATE POLICY "grt_writer_delete" ON "grt_signed_subject" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "prv_signature_detail" AS PERMISSIVE FOR ALL TO "pm_app" USING ("prv_signature_detail"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "prv_signature_detail"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("prv_signature_detail"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "prv_signature_detail"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "prv_signature_detail" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("prv_signature_detail"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("prv_signature_detail"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_event_insert" ON "prv_signature_detail" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from grt_signature_event e where e.tenant_id = "prv_signature_detail"."tenant_id" and e.id = "prv_signature_detail"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_event" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "prv_signature_detail" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- pm_app: a challenge is made and consumed once; evidence is only written and read.
GRANT SELECT, INSERT ON "grt_signature_challenge", "grt_signed_subject", "grt_signature_event", "grt_signature_supersession", "prv_signature_detail" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("consumed_at", "consumed_by_event_id") ON "grt_signature_challenge" TO "pm_app";
--> statement-breakpoint
-- Append-only: not even the table owner changes or removes evidence.
CREATE FUNCTION "signature_refuse_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
		USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_append_only';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signed_subject_append_only" BEFORE UPDATE OR DELETE ON "grt_signed_subject" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signed_subject_no_truncate" BEFORE TRUNCATE ON "grt_signed_subject" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_no_truncate" BEFORE TRUNCATE ON "grt_signature_event" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_supersession_append_only" BEFORE UPDATE OR DELETE ON "grt_signature_supersession" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "grt_signature_supersession_no_truncate" BEFORE TRUNCATE ON "grt_signature_supersession" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "prv_signature_detail_append_only" BEFORE UPDATE OR DELETE ON "prv_signature_detail" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "prv_signature_detail_no_truncate" BEFORE TRUNCATE ON "prv_signature_detail" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
-- The database says when a challenge was made, so no caller can stretch its lifetime.
CREATE FUNCTION "signature_stamp_challenge"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	NEW.created_at := clock_timestamp();
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_challenge_stamp" BEFORE INSERT ON "grt_signature_challenge" FOR EACH ROW EXECUTE FUNCTION "signature_stamp_challenge"();
--> statement-breakpoint
-- A challenge is consumed once, before it expires, by every role.
CREATE FUNCTION "signature_consume_challenge"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.consumed_at IS NOT NULL THEN
		RAISE EXCEPTION 'The challenge is already consumed'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_challenge_consumed_once';
	END IF;
	IF OLD.expires_at <= clock_timestamp() THEN
		RAISE EXCEPTION 'The challenge has expired'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_challenge_expired';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_challenge_consume" BEFORE UPDATE ON "grt_signature_challenge" FOR EACH ROW EXECUTE FUNCTION "signature_consume_challenge"();
--> statement-breakpoint
-- The earlier signature exists, and is earlier, when the next is written.
CREATE FUNCTION "signature_require_previous"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.prev_evidence_sha256 IS NULL THEN
		RETURN NEW;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.grt_signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.record_type = NEW.record_type
			AND e.record_id = NEW.record_id AND e.evidence_sha256 = NEW.prev_evidence_sha256
	) THEN
		RAISE EXCEPTION 'signature_previous_missing: the earlier signature does not exist'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_previous_missing';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.grt_signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.record_type = NEW.record_type
			AND e.record_id = NEW.record_id AND e.evidence_sha256 = NEW.prev_evidence_sha256
			AND e.signed_at >= NEW.signed_at
	) THEN
		RAISE EXCEPTION 'signature_time_not_later: a signature is later than the one before it'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_time_not_later';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_previous" BEFORE INSERT ON "grt_signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_require_previous"();
--> statement-breakpoint
-- signed_at is the database clock: a date far ahead would block the chain for good.
-- A dump restores rows before it creates triggers, so a restore is not affected. A replay of
-- old rows into a live table is a reviewed migration of the owner: it disables this trigger,
-- writes, and enables it ALWAYS again (session_replication_role does not skip it).
CREATE FUNCTION "signature_check_time"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.signed_at > now() + interval '5 seconds'
		OR NEW.signed_at < now() - interval '5 minutes'
	THEN
		RAISE EXCEPTION 'signature_time_out_of_window: signed_at is not the database time'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_time_out_of_window';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_time" BEFORE INSERT ON "grt_signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_check_time"();
--> statement-breakpoint
-- The signed subject says what the sealed statement says about the record.
CREATE FUNCTION "signature_require_subject"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	sealed jsonb := convert_from(NEW.statement_json, 'UTF8')::jsonb -> 'subject';
BEGIN
	-- It must be found: the foreign key is satisfied by a subject written later in one statement.
	IF NOT EXISTS (
		SELECT 1 FROM public.grt_signed_subject s
		WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.subject_id
			AND to_jsonb(s.record_version) IS NOT DISTINCT FROM sealed #> '{version,value}'
			AND to_jsonb(s.snapshot_schema_version)
				IS NOT DISTINCT FROM sealed -> 'snapshotSchemaVersion'
			AND to_jsonb(s.snapshot_sha256) IS NOT DISTINCT FROM sealed -> 'snapshotSha256'
			AND s.attachment_manifest IS NOT DISTINCT FROM sealed -> 'attachments'
	) THEN
		RAISE EXCEPTION 'signature_subject_mismatch: the subject differs from the statement'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_subject_mismatch';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_event_subject" BEFORE INSERT ON "grt_signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_require_subject"();
--> statement-breakpoint
-- The kept bytes are the ones whose hash was signed.
CREATE FUNCTION "signature_require_snapshot"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.grt_signature_event e
		JOIN public.grt_signed_subject s ON s.tenant_id = e.tenant_id AND s.id = e.subject_id
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.signature_event_id
			AND s.snapshot_sha256 <> encode(sha256(NEW.snapshot), 'hex')
	) THEN
		RAISE EXCEPTION 'signature_snapshot_mismatch: the snapshot is not the one that was signed'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_snapshot_mismatch';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "prv_signature_detail_snapshot" BEFORE INSERT ON "prv_signature_detail" FOR EACH ROW EXECUTE FUNCTION "signature_require_snapshot"();
--> statement-breakpoint
-- One private row per event, in the same transaction.
CREATE FUNCTION "signature_require_detail"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.prv_signature_detail d
		WHERE d.tenant_id = NEW.tenant_id AND d.signature_event_id = NEW.id
	) THEN
		RAISE EXCEPTION 'signature_detail_required: an event is written with its private detail'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_detail_required';
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_signature_event_detail" AFTER INSERT ON "grt_signature_event" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "signature_require_detail"();
--> statement-breakpoint
-- Only a later signature that still stands replaces another, so there is no ring. The lock keeps
-- two replacements on one record from each missing the other.
CREATE FUNCTION "signature_check_supersession"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	replaced_at timestamptz;
	replacement_at timestamptz;
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || NEW.record_id::text, 0));
	NEW.at := clock_timestamp();
	SELECT e.signed_at INTO replaced_at FROM public.grt_signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.signature_event_id;
	SELECT e.signed_at INTO replacement_at FROM public.grt_signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.superseded_by_event_id;
	-- A missing event is the foreign key's to refuse.
	IF replacement_at <= replaced_at THEN
		RAISE EXCEPTION 'signature_replacement_not_later: the replacement must be signed later'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_replacement_not_later';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.grt_signature_supersession s
		WHERE s.tenant_id = NEW.tenant_id AND s.signature_event_id = NEW.superseded_by_event_id
	) THEN
		RAISE EXCEPTION 'signature_replacement_superseded: the replacement was itself replaced'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_replacement_superseded';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_signature_supersession_order" BEFORE INSERT ON "grt_signature_supersession" FOR EACH ROW EXECUTE FUNCTION "signature_check_supersession"();
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ALWAYS TRIGGER "grt_signed_subject_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signed_subject" ENABLE ALWAYS TRIGGER "grt_signed_subject_no_truncate";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_no_truncate";
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ALWAYS TRIGGER "grt_signature_supersession_append_only";
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ALWAYS TRIGGER "grt_signature_supersession_no_truncate";
--> statement-breakpoint
ALTER TABLE "prv_signature_detail" ENABLE ALWAYS TRIGGER "prv_signature_detail_append_only";
--> statement-breakpoint
ALTER TABLE "prv_signature_detail" ENABLE ALWAYS TRIGGER "prv_signature_detail_no_truncate";
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ENABLE ALWAYS TRIGGER "grt_signature_challenge_stamp";
--> statement-breakpoint
ALTER TABLE "grt_signature_challenge" ENABLE ALWAYS TRIGGER "grt_signature_challenge_consume";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_previous";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_time";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_subject";
--> statement-breakpoint
ALTER TABLE "prv_signature_detail" ENABLE ALWAYS TRIGGER "prv_signature_detail_snapshot";
--> statement-breakpoint
ALTER TABLE "grt_signature_event" ENABLE ALWAYS TRIGGER "grt_signature_event_detail";
--> statement-breakpoint
ALTER TABLE "grt_signature_supersession" ENABLE ALWAYS TRIGGER "grt_signature_supersession_order";
