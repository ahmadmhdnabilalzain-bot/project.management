-- Evidence of signatures on records every party of the project reads (rulings R9 and R9-GRT: a table
-- holds one class). The same shape and rules as the grt_ set of 0045, without the record grant.
-- Rollback/restore: while the tables are empty, drop the five tables and the five *_wsh functions.
CREATE TABLE "prv_wsh_signature_detail" (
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
	CONSTRAINT "prv_wsh_signature_detail_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "prv_wsh_signature_detail_event_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "prv_wsh_signature_detail_sid" CHECK ("prv_wsh_signature_detail"."sid_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "prv_wsh_signature_detail_channel" CHECK ("prv_wsh_signature_detail"."channel" in ('web_bff', 'mobile_bearer')),
	CONSTRAINT "prv_wsh_signature_detail_snapshot_size" CHECK (octet_length("prv_wsh_signature_detail"."snapshot") between 1 and 1048576)
);
--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signature_challenge" (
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
	CONSTRAINT "signature_challenge_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_challenge_digest" CHECK ("signature_challenge"."subject_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "signature_challenge_sid" CHECK ("signature_challenge"."sid_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "signature_challenge_lifetime" CHECK ("signature_challenge"."expires_at" > "signature_challenge"."created_at" and "signature_challenge"."expires_at" <= "signature_challenge"."created_at" + interval '10 minutes'),
	CONSTRAINT "signature_challenge_consumed" CHECK (("signature_challenge"."consumed_at" is null) = ("signature_challenge"."consumed_by_event_id" is null))
);
--> statement-breakpoint
ALTER TABLE "signature_challenge" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signature_event" (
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
	CONSTRAINT "signature_event_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_event_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "signature_event_evidence_uq" UNIQUE("tenant_id","record_type","record_id","evidence_sha256"),
	CONSTRAINT "signature_event_chain_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","record_type","record_id","prev_evidence_sha256"),
	CONSTRAINT "signature_event_challenge_uq" UNIQUE("tenant_id","challenge_id"),
	CONSTRAINT "signature_event_not_own_previous" CHECK ("signature_event"."prev_evidence_sha256" <> "signature_event"."evidence_sha256"),
	CONSTRAINT "signature_event_kind" CHECK ("signature_event"."kind" in ('signature', 'acknowledgement', 'stamp_application')),
	CONSTRAINT "signature_event_level" CHECK ("signature_event"."level" = 'basic'),
	CONSTRAINT "signature_event_acr" CHECK ("signature_event"."acr" in ('pm-password', 'pm-mfa')),
	CONSTRAINT "signature_event_mark" CHECK ("signature_event"."mark_kind" in ('drawn', 'typed', 'none')),
	CONSTRAINT "signature_event_mark_digest" CHECK (("signature_event"."mark_kind" = 'none') = ("signature_event"."mark_sha256" is null) and "signature_event"."mark_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "signature_event_statement_digest" CHECK (encode(sha256("signature_event"."statement_json"), 'hex') = "signature_event"."statement_sha256"),
	CONSTRAINT "signature_event_evidence_digest" CHECK (encode(sha256("signature_event"."envelope_json"), 'hex') = "signature_event"."evidence_sha256"),
	CONSTRAINT "signature_event_says_tenant_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{tenantId}') is not distinct from coalesce(to_jsonb("signature_event"."tenant_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_project_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{projectId}') is not distinct from coalesce(to_jsonb("signature_event"."project_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_record_type" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{subject,recordType}') is not distinct from coalesce(to_jsonb("signature_event"."record_type"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_record_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{subject,recordId}') is not distinct from coalesce(to_jsonb("signature_event"."record_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_kind" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{kind}') is not distinct from coalesce(to_jsonb("signature_event"."kind"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_level" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{level}') is not distinct from coalesce(to_jsonb("signature_event"."level"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_signer_user_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,userId}') is not distinct from coalesce(to_jsonb("signature_event"."signer_user_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_signer_organisation_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,organisationId}') is not distinct from coalesce(to_jsonb("signature_event"."signer_org_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_role_key" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,roleKey}') is not distinct from coalesce(to_jsonb("signature_event"."role_key"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_acting_for_user_id" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{signer,actingForUserId}') is not distinct from coalesce(to_jsonb("signature_event"."acting_for_user_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_intent_code" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{intent,code}') is not distinct from coalesce(to_jsonb("signature_event"."intent_code"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_intent_version" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{intent,version}') is not distinct from coalesce(to_jsonb("signature_event"."intent_version"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_signed_at" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{signedAt}') is not distinct from to_jsonb(to_char("signature_event"."signed_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
	CONSTRAINT "signature_event_says_mark_kind" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{mark,kind}') is not distinct from coalesce(to_jsonb("signature_event"."mark_kind"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_mark_sha256" CHECK ((convert_from("signature_event"."statement_json", 'UTF8')::jsonb #> '{mark,sha256}') is not distinct from coalesce(to_jsonb("signature_event"."mark_sha256"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_auth_time" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,authTime}') is not distinct from to_jsonb(to_char("signature_event"."auth_time" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
	CONSTRAINT "signature_event_says_acr" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,acr}') is not distinct from coalesce(to_jsonb("signature_event"."acr"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_step_up_event_id" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{auth,stepupRef}') is not distinct from coalesce(to_jsonb("signature_event"."step_up_event_id"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_statement_sha256" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{statementSha256}') is not distinct from coalesce(to_jsonb("signature_event"."statement_sha256"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_previous_evidence_sha256" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{prevEvidenceSha256}') is not distinct from coalesce(to_jsonb("signature_event"."prev_evidence_sha256"), 'null'::jsonb)),
	CONSTRAINT "signature_event_says_seal_kid" CHECK ((convert_from("signature_event"."envelope_json", 'UTF8')::jsonb #> '{seal,kid}') is not distinct from coalesce(to_jsonb("signature_event"."seal_kid"), 'null'::jsonb)),
	CONSTRAINT "signature_event_seal" CHECK (octet_length("signature_event"."seal_signature") = 64)
);
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signature_supersession" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"signature_event_id" uuid NOT NULL,
	"superseded_by_event_id" uuid NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signature_supersession_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_supersession_once_uq" UNIQUE("tenant_id","signature_event_id"),
	CONSTRAINT "signature_supersession_not_itself" CHECK ("signature_supersession"."signature_event_id" <> "signature_supersession"."superseded_by_event_id")
);
--> statement-breakpoint
ALTER TABLE "signature_supersession" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "signed_subject" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"record_version" bigint NOT NULL,
	"snapshot_schema_version" integer NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"attachment_manifest" jsonb NOT NULL,
	CONSTRAINT "signed_subject_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signed_subject_record_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id"),
	CONSTRAINT "signed_subject_digest" CHECK ("signed_subject"."snapshot_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "signed_subject" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ADD CONSTRAINT "prv_wsh_signature_detail_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ADD CONSTRAINT "prv_wsh_signature_detail_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_challenge" ADD CONSTRAINT "signature_challenge_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_challenge" ADD CONSTRAINT "signature_challenge_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_event" ADD CONSTRAINT "signature_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_event" ADD CONSTRAINT "signature_event_subject_fk" FOREIGN KEY ("tenant_id","project_id","subject_id","record_type","record_id") REFERENCES "public"."signed_subject"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_event" ADD CONSTRAINT "signature_event_previous_fk" FOREIGN KEY ("tenant_id","record_type","record_id","prev_evidence_sha256") REFERENCES "public"."signature_event"("tenant_id","record_type","record_id","evidence_sha256") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_event" ADD CONSTRAINT "signature_event_seal_key_fk" FOREIGN KEY ("tenant_id","seal_kid") REFERENCES "public"."signature_key"("tenant_id","kid") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_event" ADD CONSTRAINT "signature_event_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_supersession" ADD CONSTRAINT "signature_supersession_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_supersession" ADD CONSTRAINT "signature_supersession_event_fk" FOREIGN KEY ("tenant_id","project_id","signature_event_id","record_type","record_id") REFERENCES "public"."signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_supersession" ADD CONSTRAINT "signature_supersession_replacement_fk" FOREIGN KEY ("tenant_id","project_id","superseded_by_event_id","record_type","record_id") REFERENCES "public"."signature_event"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_supersession" ADD CONSTRAINT "signature_supersession_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signed_subject" ADD CONSTRAINT "signed_subject_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signed_subject" ADD CONSTRAINT "signed_subject_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signature_challenge_expiry_idx" ON "signature_challenge" USING btree ("tenant_id","expires_at");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "prv_wsh_signature_detail" AS PERMISSIVE FOR ALL TO "pm_app" USING ("prv_wsh_signature_detail"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "prv_wsh_signature_detail"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("prv_wsh_signature_detail"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "prv_wsh_signature_detail"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "prv_wsh_signature_detail" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("prv_wsh_signature_detail"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("prv_wsh_signature_detail"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_event_insert" ON "prv_wsh_signature_detail" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from signature_event e where e.tenant_id = "prv_wsh_signature_detail"."tenant_id" and e.id = "prv_wsh_signature_detail"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "signature_challenge" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_company_select" ON "signature_challenge" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_own_company_update" ON "signature_challenge" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("signature_challenge"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signature_challenge" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_challenge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_challenge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signature_challenge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_challenge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signature_challenge" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signature_challenge" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "signature_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("signature_event"."signer_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signature_event" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signature_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signature_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signature_event" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_own_company_insert" ON "signature_supersession" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from signature_event e where e.tenant_id = "signature_supersession"."tenant_id" and e.id = "signature_supersession"."signature_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) and exists (select 1 from signature_event e where e.tenant_id = "signature_supersession"."tenant_id" and e.id = "signature_supersession"."superseded_by_event_id" and e.signer_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signature_supersession" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_supersession"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_supersession"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signature_supersession"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signature_supersession"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signature_supersession" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signature_supersession" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "signed_subject" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signed_subject"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signed_subject"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("signed_subject"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "signed_subject"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "signature_writer_insert" ON "signed_subject" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "signature_writer_update" ON "signed_subject" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "signature_challenge" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signed_subject" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signature_event" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signature_supersession" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "signature_challenge", "signed_subject", "signature_event", "signature_supersession", "prv_wsh_signature_detail" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("consumed_at", "consumed_by_event_id") ON "signature_challenge" TO "pm_app";
--> statement-breakpoint
CREATE FUNCTION "signature_require_previous_wsh"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.prev_evidence_sha256 IS NULL THEN
		RETURN NEW;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.record_type = NEW.record_type
			AND e.record_id = NEW.record_id AND e.evidence_sha256 = NEW.prev_evidence_sha256
	) THEN
		RAISE EXCEPTION 'signature_previous_missing: the earlier signature does not exist'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_previous_missing';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.signature_event e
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
CREATE FUNCTION "signature_require_subject_wsh"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	sealed jsonb := convert_from(NEW.statement_json, 'UTF8')::jsonb -> 'subject';
BEGIN
	-- It must be found: the foreign key is satisfied by a subject written later in one statement.
	IF NOT EXISTS (
		SELECT 1 FROM public.signed_subject s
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
CREATE FUNCTION "signature_require_snapshot_wsh"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.signature_event e
		JOIN public.signed_subject s ON s.tenant_id = e.tenant_id AND s.id = e.subject_id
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
CREATE FUNCTION "signature_require_detail_wsh"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.prv_wsh_signature_detail d
		WHERE d.tenant_id = NEW.tenant_id AND d.signature_event_id = NEW.id
	) THEN
		RAISE EXCEPTION 'signature_detail_required: an event is written with its private detail'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_detail_required';
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "signature_check_supersession_wsh"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	replaced_at timestamptz;
	replacement_at timestamptz;
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || NEW.record_id::text, 0));
	NEW.at := clock_timestamp();
	SELECT e.signed_at INTO replaced_at FROM public.signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.signature_event_id;
	SELECT e.signed_at INTO replacement_at FROM public.signature_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.superseded_by_event_id;
	-- A missing event is the foreign key's to refuse.
	IF replacement_at <= replaced_at THEN
		RAISE EXCEPTION 'signature_replacement_not_later: the replacement must be signed later'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_replacement_not_later';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.signature_supersession s
		WHERE s.tenant_id = NEW.tenant_id AND s.signature_event_id = NEW.superseded_by_event_id
	) THEN
		RAISE EXCEPTION 'signature_replacement_superseded: the replacement was itself replaced'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_replacement_superseded';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "signed_subject_append_only" BEFORE UPDATE OR DELETE ON "signed_subject" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signed_subject_no_truncate" BEFORE TRUNCATE ON "signed_subject" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signature_event_append_only" BEFORE UPDATE OR DELETE ON "signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signature_event_no_truncate" BEFORE TRUNCATE ON "signature_event" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signature_supersession_append_only" BEFORE UPDATE OR DELETE ON "signature_supersession" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signature_supersession_no_truncate" BEFORE TRUNCATE ON "signature_supersession" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "prv_wsh_signature_detail_append_only" BEFORE UPDATE OR DELETE ON "prv_wsh_signature_detail" FOR EACH ROW EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "prv_wsh_signature_detail_no_truncate" BEFORE TRUNCATE ON "prv_wsh_signature_detail" FOR EACH STATEMENT EXECUTE FUNCTION "signature_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "signature_challenge_stamp" BEFORE INSERT ON "signature_challenge" FOR EACH ROW EXECUTE FUNCTION "signature_stamp_challenge"();
--> statement-breakpoint
CREATE TRIGGER "signature_challenge_consume" BEFORE UPDATE ON "signature_challenge" FOR EACH ROW EXECUTE FUNCTION "signature_consume_challenge"();
--> statement-breakpoint
CREATE TRIGGER "signature_event_previous" BEFORE INSERT ON "signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_require_previous_wsh"();
--> statement-breakpoint
CREATE TRIGGER "signature_event_time" BEFORE INSERT ON "signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_check_time"();
--> statement-breakpoint
CREATE TRIGGER "signature_event_subject" BEFORE INSERT ON "signature_event" FOR EACH ROW EXECUTE FUNCTION "signature_require_subject_wsh"();
--> statement-breakpoint
CREATE TRIGGER "prv_wsh_signature_detail_snapshot" BEFORE INSERT ON "prv_wsh_signature_detail" FOR EACH ROW EXECUTE FUNCTION "signature_require_snapshot_wsh"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "signature_event_detail" AFTER INSERT ON "signature_event" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "signature_require_detail_wsh"();
--> statement-breakpoint
CREATE TRIGGER "signature_supersession_order" BEFORE INSERT ON "signature_supersession" FOR EACH ROW EXECUTE FUNCTION "signature_check_supersession_wsh"();
--> statement-breakpoint
ALTER TABLE "signed_subject" ENABLE ALWAYS TRIGGER "signed_subject_append_only";
--> statement-breakpoint
ALTER TABLE "signed_subject" ENABLE ALWAYS TRIGGER "signed_subject_no_truncate";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_append_only";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_no_truncate";
--> statement-breakpoint
ALTER TABLE "signature_supersession" ENABLE ALWAYS TRIGGER "signature_supersession_append_only";
--> statement-breakpoint
ALTER TABLE "signature_supersession" ENABLE ALWAYS TRIGGER "signature_supersession_no_truncate";
--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ENABLE ALWAYS TRIGGER "prv_wsh_signature_detail_append_only";
--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ENABLE ALWAYS TRIGGER "prv_wsh_signature_detail_no_truncate";
--> statement-breakpoint
ALTER TABLE "signature_challenge" ENABLE ALWAYS TRIGGER "signature_challenge_stamp";
--> statement-breakpoint
ALTER TABLE "signature_challenge" ENABLE ALWAYS TRIGGER "signature_challenge_consume";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_previous";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_time";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_subject";
--> statement-breakpoint
ALTER TABLE "prv_wsh_signature_detail" ENABLE ALWAYS TRIGGER "prv_wsh_signature_detail_snapshot";
--> statement-breakpoint
ALTER TABLE "signature_event" ENABLE ALWAYS TRIGGER "signature_event_detail";
--> statement-breakpoint
ALTER TABLE "signature_supersession" ENABLE ALWAYS TRIGGER "signature_supersession_order";
--> statement-breakpoint
-- The signed fields of a variation carry the price; every party reads their hash. This value,
-- which only the money side reads (row security of the table), keeps the amount unguessable.
ALTER TABLE "variation_commercial" ADD COLUMN "signing_salt" uuid DEFAULT gen_random_uuid() NOT NULL;
