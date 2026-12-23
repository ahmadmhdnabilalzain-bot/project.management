-- M11-6a: the organisation chart (design docs/design/staff-and-company-documents.md sections 2.8
-- and 7). Additive: three new tables. Rollback: revert the code and leave the tables, or drop
-- position_holder, project_position, position_requirement and function
-- project_position_staff_only() while they hold nothing that must be kept.
CREATE TABLE "project_position" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"staff_role_id" uuid NOT NULL,
	"slot_label" text,
	"title_en" text,
	"title_ar" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "project_position_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "project_position_slot_length" CHECK (char_length("project_position"."slot_label") <= 40),
	CONSTRAINT "project_position_title_en_length" CHECK (char_length("project_position"."title_en") <= 80),
	CONSTRAINT "project_position_title_ar_length" CHECK (char_length("project_position"."title_ar") <= 80)
);
--> statement-breakpoint
CREATE TABLE "position_holder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"position_id" uuid NOT NULL,
	"holder_kind" text NOT NULL,
	"user_id" uuid,
	"contact_name" text,
	"contact_work_phone" text,
	"contact_work_email" text,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"is_primary" boolean DEFAULT true NOT NULL,
	"contact_visibility" text DEFAULT 'project' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "position_holder_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "position_holder_kind_valid" CHECK ("position_holder"."holder_kind" in ('user', 'contact')),
	CONSTRAINT "position_holder_one_person" CHECK (("position_holder"."holder_kind" = 'user') = ("position_holder"."user_id" is not null) and ("position_holder"."holder_kind" = 'contact') = ("position_holder"."contact_name" is not null)),
	CONSTRAINT "position_holder_contact_details" CHECK ("position_holder"."holder_kind" = 'contact' or ("position_holder"."contact_work_phone" is null and "position_holder"."contact_work_email" is null)),
	CONSTRAINT "position_holder_visibility_valid" CHECK ("position_holder"."contact_visibility" in ('project', 'organisation', 'hidden')),
	CONSTRAINT "position_holder_dates_ordered" CHECK ("position_holder"."valid_to" >= "position_holder"."valid_from"),
	CONSTRAINT "position_holder_name_length" CHECK (char_length("position_holder"."contact_name") <= 120),
	CONSTRAINT "position_holder_phone_length" CHECK (char_length("position_holder"."contact_work_phone") <= 30),
	CONSTRAINT "position_holder_email_length" CHECK (char_length("position_holder"."contact_work_email") <= 254)
);
--> statement-breakpoint
CREATE TABLE "position_requirement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"party_type" text NOT NULL,
	"staff_role_id" uuid NOT NULL,
	"min_count" integer NOT NULL,
	"basis" text NOT NULL,
	CONSTRAINT "position_requirement_party_role_uq" UNIQUE("tenant_id","party_type","staff_role_id"),
	CONSTRAINT "position_requirement_min_count" CHECK ("position_requirement"."min_count" between 1 and 20),
	CONSTRAINT "position_requirement_basis_valid" CHECK ("position_requirement"."basis" in ('law', 'practice'))
);
--> statement-breakpoint
ALTER TABLE "project_position" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_position" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "position_holder" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "position_holder" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "position_requirement" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "position_requirement" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_holder" ADD CONSTRAINT "position_holder_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_requirement" ADD CONSTRAINT "position_requirement_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_participant_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_role_fk" FOREIGN KEY ("tenant_id","staff_role_id") REFERENCES "public"."staff_role"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_holder" ADD CONSTRAINT "position_holder_position_fk" FOREIGN KEY ("tenant_id","project_id","position_id") REFERENCES "public"."project_position"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_holder" ADD CONSTRAINT "position_holder_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_position" ADD CONSTRAINT "project_position_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_holder" ADD CONSTRAINT "position_holder_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_holder" ADD CONSTRAINT "position_holder_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "position_requirement" ADD CONSTRAINT "position_requirement_role_fk" FOREIGN KEY ("tenant_id","staff_role_id") REFERENCES "public"."staff_role"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "project_position_participant_idx" ON "project_position" USING btree ("tenant_id","project_id","participant_id");
--> statement-breakpoint
-- At most one primary holder of a seat at a time: the constraint settles a race.
CREATE UNIQUE INDEX "position_holder_primary_uq" ON "position_holder" USING btree ("tenant_id","position_id") WHERE "position_holder"."is_primary" and "position_holder"."valid_to" is null and "position_holder"."deleted_at" is null;
--> statement-breakpoint
CREATE INDEX "position_holder_position_idx" ON "position_holder" USING btree ("tenant_id","project_id","position_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "project_position" AS PERMISSIVE FOR ALL TO "pm_app" USING ("project_position"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_position"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("project_position"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_position"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "position_holder" AS PERMISSIVE FOR ALL TO "pm_app" USING ("position_holder"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "position_holder"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("position_holder"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "position_holder"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "position_requirement" AS PERMISSIVE FOR ALL TO public USING ("position_requirement"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("position_requirement"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- A seat is for staff. A trade or labour role would put a worker's name on a chart that the client
-- and the consultant read (named-people-privacy.md, RULINGS §14), so the database refuses it.
CREATE FUNCTION "public"."project_position_staff_only"() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.staff_role r
		WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.staff_role_id
			AND r.tier IN ('management', 'engineer', 'supervisor')
	) THEN
		RAISE EXCEPTION 'a seat on the organisation chart is for a staff role'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'project_position_staff_only';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."project_position_staff_only"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "project_position_staff_only" BEFORE INSERT OR UPDATE ON "project_position"
FOR EACH ROW EXECUTE FUNCTION "public"."project_position_staff_only"();
--> statement-breakpoint
CREATE TRIGGER "project_position_bump_row_version" BEFORE UPDATE ON "project_position"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "position_holder_bump_row_version" BEFORE UPDATE ON "position_holder"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- Nothing is deleted: a removed seat or holder is marked. Reference rows are read only.
GRANT SELECT, INSERT ON "project_position", "position_holder" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("slot_label", "title_en", "title_ar", "updated_by", "updated_at", "row_version", "deleted_at") ON "project_position" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("contact_name", "contact_work_phone", "contact_work_email", "valid_to", "is_primary", "contact_visibility", "updated_by", "updated_at", "row_version", "deleted_at") ON "position_holder" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ON "position_requirement" TO "pm_app";
