-- M03-5a: the register of company stamps (design docs/design/digital-signatures-basic.md section 9).
-- Additive: three new tables. Rollback: revert the code and leave the tables.
CREATE TABLE "org_stamp_signatory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"stamp_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role_label" text NOT NULL,
	"authorised_by" uuid NOT NULL,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "org_stamp_signatory_not_self" CHECK ("org_stamp_signatory"."authorised_by" <> "org_stamp_signatory"."user_id"),
	CONSTRAINT "org_stamp_signatory_role_length" CHECK (char_length("org_stamp_signatory"."role_label") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "org_stamp_signatory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_stamp_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"stamp_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"image" "bytea" NOT NULL,
	"image_sha256" text NOT NULL,
	"text_en" text NOT NULL,
	"text_ar" text NOT NULL,
	"status" text DEFAULT 'current' NOT NULL,
	"revoke_reason" text,
	"revoke_effective_from" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_stamp_version_no" UNIQUE("tenant_id","owner_org_id","stamp_id","version_no"),
	CONSTRAINT "org_stamp_version_status_valid" CHECK ("org_stamp_version"."status" in ('current', 'retired', 'revoked')),
	CONSTRAINT "org_stamp_version_reason_valid" CHECK ("org_stamp_version"."revoke_reason" in ('retired', 'replaced', 'compromised')),
	CONSTRAINT "org_stamp_version_revoked_says_why" CHECK (("org_stamp_version"."status" = 'revoked') = ("org_stamp_version"."revoke_reason" is not null and "org_stamp_version"."revoke_effective_from" is not null)),
	CONSTRAINT "org_stamp_version_digest" CHECK ("org_stamp_version"."image_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "org_stamp_version_image_size" CHECK (octet_length("org_stamp_version"."image") between 1 and 512000)
);
--> statement-breakpoint
ALTER TABLE "org_stamp_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_stamp" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"revoke_requested_by" uuid,
	"revoke_reason" text,
	"revoke_effective_from" timestamp with time zone,
	"revoked_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "org_stamp_owner_key" UNIQUE("tenant_id","owner_org_id","id"),
	CONSTRAINT "org_stamp_purpose_valid" CHECK ("org_stamp"."purpose" in ('submission', 'review')),
	CONSTRAINT "org_stamp_status_valid" CHECK ("org_stamp"."status" in ('draft', 'active', 'revoked')),
	CONSTRAINT "org_stamp_reason_valid" CHECK ("org_stamp"."revoke_reason" in ('retired', 'replaced', 'compromised')),
	CONSTRAINT "org_stamp_revoked_by_two" CHECK ("org_stamp"."status" <> 'revoked' or ("org_stamp"."revoked_by" is not null and "org_stamp"."revoke_requested_by" is not null and "org_stamp"."revoked_by" <> "org_stamp"."revoke_requested_by" and "org_stamp"."revoke_reason" is not null and "org_stamp"."revoke_effective_from" is not null)),
	CONSTRAINT "org_stamp_name_length" CHECK (char_length("org_stamp"."name") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "org_stamp" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "org_stamp_signatory" ADD CONSTRAINT "org_stamp_signatory_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp_signatory" ADD CONSTRAINT "org_stamp_signatory_stamp_fk" FOREIGN KEY ("tenant_id","owner_org_id","stamp_id") REFERENCES "public"."org_stamp"("tenant_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp_signatory" ADD CONSTRAINT "org_stamp_signatory_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp_version" ADD CONSTRAINT "org_stamp_version_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp_version" ADD CONSTRAINT "org_stamp_version_stamp_fk" FOREIGN KEY ("tenant_id","owner_org_id","stamp_id") REFERENCES "public"."org_stamp"("tenant_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp" ADD CONSTRAINT "org_stamp_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_stamp" ADD CONSTRAINT "org_stamp_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "org_stamp_signatory_one_live" ON "org_stamp_signatory" USING btree ("tenant_id","owner_org_id","stamp_id","user_id") WHERE "org_stamp_signatory"."valid_to" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "org_stamp_version_one_current" ON "org_stamp_version" USING btree ("tenant_id","owner_org_id","stamp_id") WHERE "org_stamp_version"."status" = 'current';--> statement-breakpoint
CREATE UNIQUE INDEX "org_stamp_one_per_purpose" ON "org_stamp" USING btree ("tenant_id","owner_org_id","purpose") WHERE "org_stamp"."status" <> 'revoked';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "org_stamp_signatory" AS PERMISSIVE FOR ALL TO "pm_app" USING ("org_stamp_signatory"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("org_stamp_signatory"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "org_stamp_signatory" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("org_stamp_signatory"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("org_stamp_signatory"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "org_stamp_version" AS PERMISSIVE FOR ALL TO "pm_app" USING ("org_stamp_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("org_stamp_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "org_stamp_version" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("org_stamp_version"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("org_stamp_version"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "org_stamp" AS PERMISSIVE FOR ALL TO "pm_app" USING ("org_stamp"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("org_stamp"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "org_stamp" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("org_stamp"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("org_stamp"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "org_stamp" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "org_stamp_version" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "org_stamp_signatory" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "org_stamp_bump_row_version" BEFORE UPDATE ON "org_stamp"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- Nothing is deleted, and an image, its words and who authorised whom are never rewritten.
GRANT SELECT, INSERT ON "org_stamp", "org_stamp_version", "org_stamp_signatory" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "revoke_requested_by", "revoke_reason", "revoke_effective_from", "revoked_by", "updated_at", "row_version") ON "org_stamp" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "revoke_reason", "revoke_effective_from") ON "org_stamp_version" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("valid_to", "removed_by") ON "org_stamp_signatory" TO "pm_app";
