-- Tenancy core (Phase 3, slice 1): users, organisations, memberships, project
-- participants, project members and their role assignments. Every table is
-- tenant-owned: tenant_id NOT NULL, RLS enabled and forced, one tenant_isolation
-- policy (USING and WITH CHECK) exactly like 0000_init. Cross-table references
-- are composite (tenant_id, id) foreign keys, so a row can never point at
-- another tenant's row. Requires the runtime role `pm_app` (see 0000_init).
-- Also creates identity_tenant, the global login index (ADR-0005 Amendment 1):
-- owned by the migrator, no RLS and NO grants to pm_app. The runtime role reaches
-- it only through three SECURITY DEFINER functions with a pinned search_path;
-- the two writers take the tenant from app.tenant_id, never from an argument.
-- Also creates user_invitations: single-use invitation tokens (SHA-256 hash only) by which
-- the holder of a login identity links it to a user; users.identity_id is a uuid.
-- Rollback/restore: drop table user_invitations, then drop functions tenants_for_identity, register_identity_tenant
-- and unregister_identity_tenant, then tables identity_tenant, project_member_roles,
-- project_members, participants, memberships, organisations, users in that order,
-- then drop constraint projects_tenant_id_id_unique; or restore the pre-migration backup.

-- Target of the composite foreign keys below; must exist before they are added.
ALTER TABLE "projects" ADD CONSTRAINT "projects_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"job_title" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "memberships_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "memberships_status_valid" CHECK ("memberships"."status" in ('active', 'inactive')),
	CONSTRAINT "memberships_job_title_not_blank" CHECK ("memberships"."job_title" is null or length(btrim("memberships"."job_title")) > 0),
	CONSTRAINT "memberships_version_positive" CHECK ("memberships"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_name_en" text NOT NULL,
	"legal_name_ar" text,
	"trade_licence_no" text,
	"licence_expiry" date,
	"emirate" text,
	"trn" text,
	"party_types" text[] NOT NULL,
	"parent_org_id" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "organisations_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "organisations_legal_name_en_not_blank" CHECK (length(btrim("organisations"."legal_name_en")) > 0),
	CONSTRAINT "organisations_legal_name_ar_not_blank" CHECK ("organisations"."legal_name_ar" is null or length(btrim("organisations"."legal_name_ar")) > 0),
	CONSTRAINT "organisations_emirate_valid" CHECK ("organisations"."emirate" is null or "organisations"."emirate" in ('abu_dhabi', 'dubai', 'sharjah', 'ajman', 'umm_al_quwain', 'ras_al_khaimah', 'fujairah')),
	CONSTRAINT "organisations_party_types_valid" CHECK (cardinality("organisations"."party_types") >= 1 and "organisations"."party_types" <@ array['developer', 'consultant', 'contractor', 'subcontractor', 'supplier']::text[]),
	CONSTRAINT "organisations_not_own_parent" CHECK ("organisations"."parent_org_id" is null or "organisations"."parent_org_id" <> "organisations"."id"),
	CONSTRAINT "organisations_version_positive" CHECK ("organisations"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "organisations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"party_type" text NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"invited_by" uuid,
	"contract_reference" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "participants_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "participants_tenant_id_project_id_id_unique" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "participants_party_type_valid" CHECK ("participants"."party_type" in ('developer', 'consultant', 'contractor', 'subcontractor', 'supplier')),
	CONSTRAINT "participants_status_valid" CHECK ("participants"."status" in ('invited', 'active', 'suspended', 'removed')),
	CONSTRAINT "participants_contract_reference_not_blank" CHECK ("participants"."contract_reference" is null or length(btrim("participants"."contract_reference")) > 0),
	CONSTRAINT "participants_version_positive" CHECK ("participants"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "participants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_member_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_member_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"abac_conditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "project_member_roles_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "project_member_roles_role_key_format" CHECK ("project_member_roles"."role_key" ~ '^[a-z][a-z0-9_]*$'),
	CONSTRAINT "project_member_roles_abac_is_object" CHECK (jsonb_typeof("project_member_roles"."abac_conditions") = 'object')
);
--> statement-breakpoint
ALTER TABLE "project_member_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "project_members_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "project_members_version_positive" CHECK ("project_members"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "project_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"identity_id" uuid,
	"display_name" text NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"mobile" text,
	"mfa_status" text DEFAULT 'not_enrolled' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "users_display_name_not_blank" CHECK (length(btrim("users"."display_name")) > 0),
	CONSTRAINT "users_locale_valid" CHECK ("users"."locale" in ('en', 'ar')),
	CONSTRAINT "users_mfa_status_valid" CHECK ("users"."mfa_status" in ('not_enrolled', 'enrolled')),
	CONSTRAINT "users_version_positive" CHECK ("users"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "user_invitations_token_hash_valid" CHECK ("user_invitations"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "user_invitations_expiry_after_creation" CHECK ("user_invitations"."expires_at" > "user_invitations"."created_at")
);
--> statement-breakpoint
ALTER TABLE "user_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_parent_fk" FOREIGN KEY ("tenant_id","parent_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_invited_by_fk" FOREIGN KEY ("tenant_id","invited_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member_roles" ADD CONSTRAINT "project_member_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member_roles" ADD CONSTRAINT "project_member_roles_member_fk" FOREIGN KEY ("tenant_id","project_member_id") REFERENCES "public"."project_members"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member_roles" ADD CONSTRAINT "project_member_roles_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_participant_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memberships_tenant_id_idx" ON "memberships" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "memberships_organisation_idx" ON "memberships" USING btree ("tenant_id","organisation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_user_organisation_unique" ON "memberships" USING btree ("tenant_id","user_id","organisation_id") WHERE "memberships"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "organisations_tenant_id_idx" ON "organisations" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "organisations_parent_idx" ON "organisations" USING btree ("tenant_id","parent_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participants_project_organisation_party_live_unique" ON "participants" USING btree ("tenant_id","project_id","organisation_id","party_type") WHERE "participants"."status" <> 'removed' and "participants"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "participants_tenant_id_idx" ON "participants" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "participants_organisation_idx" ON "participants" USING btree ("tenant_id","organisation_id");--> statement-breakpoint
CREATE INDEX "project_member_roles_tenant_id_idx" ON "project_member_roles" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "project_member_roles_member_idx" ON "project_member_roles" USING btree ("tenant_id","project_member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_member_roles_member_role_unique" ON "project_member_roles" USING btree ("tenant_id","project_member_id","role_key");--> statement-breakpoint
CREATE INDEX "project_members_tenant_id_idx" ON "project_members" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "project_members_user_idx" ON "project_members" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "project_members_participant_idx" ON "project_members" USING btree ("tenant_id","participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_members_project_user_unique" ON "project_members" USING btree ("tenant_id","project_id","user_id") WHERE "project_members"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "users_tenant_id_idx" ON "users" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_tenant_id_identity_id_unique" ON "users" USING btree ("tenant_id","identity_id") WHERE "users"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "user_invitations_tenant_id_idx" ON "user_invitations" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "user_invitations_user_idx" ON "user_invitations" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "memberships" AS PERMISSIVE FOR ALL TO public USING ("memberships"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("memberships"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "organisations" AS PERMISSIVE FOR ALL TO public USING ("organisations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("organisations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "participants" AS PERMISSIVE FOR ALL TO public USING ("participants"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("participants"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_member_roles" AS PERMISSIVE FOR ALL TO public USING ("project_member_roles"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("project_member_roles"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_members" AS PERMISSIVE FOR ALL TO public USING ("project_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("project_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "users" AS PERMISSIVE FOR ALL TO public USING ("users"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("users"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_invitations" AS PERMISSIVE FOR ALL TO public USING ("user_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("user_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_member_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "memberships" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "organisations" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "participants" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_member_roles" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_members" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "users" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "user_invitations" TO "pm_app";--> statement-breakpoint
CREATE TABLE "identity_tenant" (
	"identity_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "identity_tenant_pk" PRIMARY KEY("identity_id","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "identity_tenant" ADD CONSTRAINT "identity_tenant_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "identity_tenant_tenant_idx" ON "identity_tenant" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_emirate_licence_unique" ON "organisations" USING btree ("tenant_id","emirate","trade_licence_no") WHERE "organisations"."trade_licence_no" is not null and "organisations"."deleted_at" is null;--> statement-breakpoint
-- Writers: the tenant is the one bound to this transaction by withTenant, never a parameter.
-- register_identity_tenant also insists that a live user of that tenant holds the identity, so a
-- tenant can only index logins it really has. Call it after setting users.identity_id.
CREATE FUNCTION "register_identity_tenant"(p_identity_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
	IF v_tenant IS NULL THEN
		RAISE EXCEPTION 'register_identity_tenant needs a tenant-scoped transaction' USING ERRCODE = '42501';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.users
		WHERE tenant_id = v_tenant AND identity_id = p_identity_id AND deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'no live user of this tenant holds that identity' USING ERRCODE = '23503';
	END IF;
	INSERT INTO public.identity_tenant (identity_id, tenant_id) VALUES (p_identity_id, v_tenant)
	ON CONFLICT DO NOTHING;
END;
$$;--> statement-breakpoint
-- Call after clearing users.identity_id or removing the user. Keeps the row while another live user of the tenant still holds the identity.
CREATE FUNCTION "unregister_identity_tenant"(p_identity_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
	IF v_tenant IS NULL THEN
		RAISE EXCEPTION 'unregister_identity_tenant needs a tenant-scoped transaction' USING ERRCODE = '42501';
	END IF;
	DELETE FROM public.identity_tenant it
	WHERE it.identity_id = p_identity_id AND it.tenant_id = v_tenant
	AND NOT EXISTS (
		SELECT 1 FROM public.users u
		WHERE u.tenant_id = v_tenant AND u.identity_id = p_identity_id AND u.deleted_at IS NULL
	);
END;
$$;--> statement-breakpoint
-- Reader for sign-in: returns tenant ids only, across tenants by design.
CREATE FUNCTION "tenants_for_identity"(p_identity_id uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT tenant_id FROM public.identity_tenant WHERE identity_id = p_identity_id ORDER BY tenant_id;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "register_identity_tenant"(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "unregister_identity_tenant"(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "tenants_for_identity"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "register_identity_tenant"(uuid) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "unregister_identity_tenant"(uuid) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "tenants_for_identity"(uuid) TO "pm_app";
