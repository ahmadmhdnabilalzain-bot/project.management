-- Sending a consultant's answer to a subcontractor (docs/design/send-to-subcontractor.md). Three
-- tables of class PRV, private to the company that sends; no row is ever deleted.
CREATE TABLE "subcontractor_contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"subcontractor_org_id" uuid NOT NULL,
	"name" text,
	"email_sealed" "bytea",
	"sealing_key_id" text,
	"email_hash" text,
	"state" text DEFAULT 'unconfirmed' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"retired_by" uuid,
	"retired_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "subcontractor_contacts_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "subcontractor_contacts_state_valid" CHECK ("subcontractor_contacts"."state" in ('unconfirmed', 'confirmed', 'retired')),
	CONSTRAINT "subcontractor_contacts_name_length" CHECK (char_length("subcontractor_contacts"."name") between 1 and 120),
	CONSTRAINT "subcontractor_contacts_hash_format" CHECK ("subcontractor_contacts"."email_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "subcontractor_contacts_address_kept_while_live" CHECK (("subcontractor_contacts"."state" = 'retired') = ("subcontractor_contacts"."email_sealed" is null) and ("subcontractor_contacts"."email_sealed" is null) = ("subcontractor_contacts"."sealing_key_id" is null)),
	CONSTRAINT "subcontractor_contacts_erased_only_when_retired" CHECK ("subcontractor_contacts"."state" = 'retired' or ("subcontractor_contacts"."name" is not null and "subcontractor_contacts"."email_hash" is not null)),
	CONSTRAINT "subcontractor_contacts_second_person" CHECK ("subcontractor_contacts"."confirmed_by" is distinct from "subcontractor_contacts"."created_by" and ("subcontractor_contacts"."confirmed_by" is null) = ("subcontractor_contacts"."confirmed_at" is null) and ("subcontractor_contacts"."state" <> 'confirmed' or "subcontractor_contacts"."confirmed_by" is not null) and ("subcontractor_contacts"."state" <> 'unconfirmed' or "subcontractor_contacts"."confirmed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittal_send_files" (
	"send_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"filename" text NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	CONSTRAINT "submittal_send_files_pk" PRIMARY KEY("tenant_id","send_id","attachment_id"),
	CONSTRAINT "submittal_send_files_kind_valid" CHECK ("submittal_send_files"."kind" in ('stamped', 'sheet')),
	CONSTRAINT "submittal_send_files_sha256_format" CHECK ("submittal_send_files"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "submittal_send_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittal_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"submittal_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"note" text,
	"sent_by" uuid NOT NULL,
	"handed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "submittal_sends_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "submittal_sends_status_valid" CHECK ("submittal_sends"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "submittal_sends_note_length" CHECK (char_length("submittal_sends"."note") between 1 and 500),
	CONSTRAINT "submittal_sends_failure_code_format" CHECK ("submittal_sends"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
ALTER TABLE "submittal_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" ADD CONSTRAINT "subcontractor_contacts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" ADD CONSTRAINT "subcontractor_contacts_company_fk" FOREIGN KEY ("tenant_id","subcontractor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" ADD CONSTRAINT "subcontractor_contacts_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" ADD CONSTRAINT "subcontractor_contacts_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_send_files" ADD CONSTRAINT "submittal_send_files_send_fk" FOREIGN KEY ("tenant_id","send_id") REFERENCES "public"."submittal_sends"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_sends" ADD CONSTRAINT "submittal_sends_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_sends" ADD CONSTRAINT "submittal_sends_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."subcontractor_contacts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_sends" ADD CONSTRAINT "submittal_sends_sent_by_fk" FOREIGN KEY ("tenant_id","sent_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subcontractor_contacts_live_address_uq" ON "subcontractor_contacts" USING btree ("tenant_id","project_id","owner_org_id","email_hash") WHERE "subcontractor_contacts"."state" <> 'retired';--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "subcontractor_contacts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("subcontractor_contacts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontractor_contacts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("subcontractor_contacts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontractor_contacts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "subcontractor_contacts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("subcontractor_contacts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("subcontractor_contacts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_send_files" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_send_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_send_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_send_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_send_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "submittal_send_files" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_send_files"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("submittal_send_files"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_sends" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_sends"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_sends"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_sends"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_sends"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "submittal_sends" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_sends"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("submittal_sends"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "subcontractor_contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_sends" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_send_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "subcontractor_contacts" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "submittal_sends" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "submittal_send_files" TO "pm_app";--> statement-breakpoint
-- A contact is added unconfirmed, confirmed once by another person, and retired once. Who it is
-- never changes. A retired one only loses its name and hash, no sooner than thirty days after.
CREATE FUNCTION "subcontractor_contacts_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'unconfirmed' THEN
      RAISE EXCEPTION 'a new contact is unconfirmed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."tenant_id", NEW."project_id", NEW."owner_org_id", NEW."subcontractor_org_id",
      NEW."created_by", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."tenant_id", OLD."project_id", OLD."owner_org_id", OLD."subcontractor_org_id",
      OLD."created_by", OLD."created_at") THEN
    RAISE EXCEPTION 'a contact is not edited: retire it and add another'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."state" = 'retired' THEN
    IF NEW."state" = 'retired' AND NEW."name" IS NULL AND NEW."email_hash" IS NULL
       AND NEW."email_sealed" IS NULL AND OLD."retired_at" <= now() - interval '30 days' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a retired contact only loses its name, thirty days on'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."name", NEW."email_hash") IS DISTINCT FROM (OLD."name", OLD."email_hash") THEN
    RAISE EXCEPTION 'a contact is not edited: retire it and add another'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."state" = 'unconfirmed' AND OLD."state" <> 'unconfirmed') THEN
    RAISE EXCEPTION 'a contact does not go back' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state" <> 'retired' AND NEW."email_sealed" IS DISTINCT FROM OLD."email_sealed" THEN
    RAISE EXCEPTION 'the address of a contact does not change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "subcontractor_contacts_guard" BEFORE INSERT OR UPDATE ON "subcontractor_contacts"
  FOR EACH ROW EXECUTE FUNCTION "subcontractor_contacts_guard"();--> statement-breakpoint
-- What was sent is a record: after the insert only the job's own columns move, and a finished send
-- stays finished.
CREATE FUNCTION "submittal_sends_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."tenant_id", NEW."project_id", NEW."owner_org_id", NEW."submittal_id",
      NEW."revision_id", NEW."contact_id", NEW."note", NEW."sent_by", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."tenant_id", OLD."project_id", OLD."owner_org_id", OLD."submittal_id",
      OLD."revision_id", OLD."contact_id", OLD."note", OLD."sent_by", OLD."created_at") THEN
    RAISE EXCEPTION 'what was sent does not change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('succeeded', 'failed') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'a finished send stays finished' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IN ('succeeded', 'failed') AND OLD."status" NOT IN ('succeeded', 'failed') THEN
    NEW."finished_at" = now();
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_sends_guard" BEFORE UPDATE ON "submittal_sends"
  FOR EACH ROW EXECUTE FUNCTION "submittal_sends_guard"();
