-- Party catalogue v2 (spec 01 R-55, PARTIES.md section 1.1): party types, derived party class and tier,
-- access mode, specialism and authority kind.
--
-- Old ids move to the default type of their class (R-55). This table is the whole mapping, and any other
-- value stops the migration instead of getting a default:
--   developer     -> developer
--   consultant    -> lead_consultant
--   contractor    -> main_contractor
--   subcontractor -> domestic_subcontractor
--   supplier      -> supplier
-- The mapping is injective, so the live-row uniqueness of (project, organisation, party type) holds before
-- and after. Every migrated participant keeps access_mode 'user', which is what the old ids meant.
ALTER TABLE "organisations" DROP CONSTRAINT "organisations_party_types_valid";--> statement-breakpoint
ALTER TABLE "participants" DROP CONSTRAINT "participants_party_type_valid";--> statement-breakpoint
DROP INDEX "participants_project_organisation_party_live_unique";--> statement-breakpoint
-- The tables are FORCE ROW LEVEL SECURITY and this role has no BYPASSRLS, so the data fix would see no row.
-- The table owner lifts FORCE for the two UPDATEs and puts it back in this same transaction. The window is
-- safe only because of two things: drizzle runs the whole migration in ONE transaction (a failure rolls the
-- lifted FORCE back with everything else), and ALTER TABLE ... NO FORCE takes an ACCESS EXCLUSIVE lock held to
-- the end of that transaction, so no other session can read or write these tables while FORCE is off.
-- Do not split this file into separate transactions or run its statements outside one.
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_members" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  unmapped text;
BEGIN
  SELECT string_agg(DISTINCT used_type, ', ' ORDER BY used_type) INTO unmapped
  FROM (
    SELECT party_type AS used_type FROM participants
    UNION ALL
    SELECT unnest(party_types) FROM organisations
  ) AS used
  WHERE used_type NOT IN ('developer', 'consultant', 'contractor', 'subcontractor', 'supplier');
  IF unmapped IS NOT NULL THEN
    RAISE EXCEPTION 'party catalogue v2: no mapping for party type value(s): %', unmapped;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM project_members AS member
    JOIN participants AS participant
      ON participant.tenant_id = member.tenant_id AND participant.id = member.participant_id
    WHERE participant.party_type IN ('subcontractor', 'supplier')
  ) THEN
    RAISE EXCEPTION 'party catalogue v2: project members are seated through a subcontractor or supplier, which has no login'
      USING HINT = 'Delete those project_members rows (their roles go with them), then run the migration again.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM memberships AS membership
    JOIN organisations AS organisation
      ON organisation.tenant_id = membership.tenant_id AND organisation.id = membership.organisation_id
    WHERE membership.deleted_at IS NULL
      AND organisation.party_types <@ ARRAY['subcontractor', 'supplier']::text[]
  ) THEN
    RAISE EXCEPTION 'party catalogue v2: users belong to an organisation that becomes record-only, which has no login'
      USING HINT = 'Remove those memberships, or give the organisation a party type with a login, then run the migration again.';
  END IF;
END
$$;--> statement-breakpoint
UPDATE "participants" SET "party_type" = CASE "party_type"
  WHEN 'developer' THEN 'developer'
  WHEN 'consultant' THEN 'lead_consultant'
  WHEN 'contractor' THEN 'main_contractor'
  WHEN 'subcontractor' THEN 'domestic_subcontractor'
  WHEN 'supplier' THEN 'supplier'
END;--> statement-breakpoint
UPDATE "organisations" SET "party_types" = ARRAY(
  SELECT CASE old_type
    WHEN 'developer' THEN 'developer'
    WHEN 'consultant' THEN 'lead_consultant'
    WHEN 'contractor' THEN 'main_contractor'
    WHEN 'subcontractor' THEN 'domestic_subcontractor'
    WHEN 'supplier' THEN 'supplier'
  END
  FROM unnest("party_types") WITH ORDINALITY AS old(old_type, position)
  ORDER BY position
);--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "access_mode" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
UPDATE "participants" SET "access_mode" = 'record_only' WHERE "party_type" IN ('domestic_subcontractor', 'supplier');--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "party_class" text GENERATED ALWAYS AS (case "party_type" when 'developer' then 'developer' when 'pmc' then 'developer' when 'cost_consultant' then 'developer' when 'lead_consultant' then 'consultant' when 'mep_consultant' then 'consultant' when 'design_subconsultant' then 'consultant' when 'supervision_consultant' then 'consultant' when 'main_contractor' then 'contractor' when 'enabling_contractor' then 'contractor' when 'nominated_subcontractor' then 'subcontractor' when 'domestic_subcontractor' then 'subcontractor' when 'supplier' then 'supplier' when 'manpower_agency' then 'supplier' when 'testing_lab' then 'verifier' when 'tpi_agency' then 'verifier' when 'commissioning_agent' then 'verifier' when 'hotel_operator' then 'verifier' when 'insurer_broker' then 'financier' when 'bonding_bank' then 'financier' when 'authority' then 'authority' when 'master_developer' then 'authority' when 'fm_operator' then 'operator' end) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "tier" text GENERATED ALWAYS AS (case "party_type" when 'developer' then 'ownership' when 'pmc' then 'ownership' when 'cost_consultant' then 'ownership' when 'lead_consultant' then 'consultancy' when 'mep_consultant' then 'consultancy' when 'design_subconsultant' then 'consultancy' when 'supervision_consultant' then 'consultancy' when 'main_contractor' then 'execution' when 'enabling_contractor' then 'execution' when 'nominated_subcontractor' then 'execution' when 'domestic_subcontractor' then 'execution' when 'supplier' then 'execution' when 'manpower_agency' then 'execution' when 'testing_lab' then 'verification' when 'tpi_agency' then 'verification' when 'commissioning_agent' then 'verification' when 'hotel_operator' then 'verification' when 'insurer_broker' then 'execution' when 'bonding_bank' then 'execution' when 'authority' then 'verification' when 'master_developer' then 'verification' when 'fm_operator' then 'verification' end) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "specialism" text;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "authority_kind" text;--> statement-breakpoint
ALTER TABLE "project_members" ADD COLUMN "participant_access_mode" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_tenant_id_id_access_mode_unique" UNIQUE("tenant_id","id","access_mode");--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_participant_user_mode_fk" FOREIGN KEY ("tenant_id","participant_id","participant_access_mode") REFERENCES "public"."participants"("tenant_id","id","access_mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "participants_project_organisation_party_live_unique" ON "participants" USING btree ("tenant_id","project_id","organisation_id","party_type",coalesce("specialism", ''),coalesce("authority_kind", '')) WHERE "participants"."status" <> 'removed' and "participants"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_party_types_valid" CHECK (cardinality("organisations"."party_types") >= 1 and "organisations"."party_types" <@ array['developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant', 'main_contractor', 'enabling_contractor', 'nominated_subcontractor', 'domestic_subcontractor', 'supplier', 'manpower_agency', 'testing_lab', 'tpi_agency', 'commissioning_agent', 'hotel_operator', 'insurer_broker', 'bonding_bank', 'authority', 'master_developer', 'fm_operator']::text[]);--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_access_mode_valid" CHECK ("participants"."access_mode" in ('user', 'record_only'));--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_access_mode_by_type" CHECK (("participants"."party_type" in ('nominated_subcontractor', 'domestic_subcontractor', 'supplier', 'manpower_agency', 'authority', 'master_developer', 'fm_operator') and "participants"."access_mode" = 'record_only') or ("participants"."party_type" in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant', 'main_contractor', 'enabling_contractor', 'commissioning_agent', 'hotel_operator') and "participants"."access_mode" = 'user') or "participants"."party_type" not in ('nominated_subcontractor', 'domestic_subcontractor', 'supplier', 'manpower_agency', 'authority', 'master_developer', 'fm_operator', 'developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant', 'main_contractor', 'enabling_contractor', 'commissioning_agent', 'hotel_operator'));--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_specialism_valid" CHECK ("participants"."specialism" is null or ("participants"."party_type" = 'design_subconsultant' and "participants"."specialism" in ('architecture', 'structural', 'geotechnical', 'mep', 'facade', 'acoustic', 'vertical_transport', 'fire_life_safety', 'sustainability', 'bim', 'landscape', 'interior_design', 'traffic', 'surveying')) or ("participants"."party_type" in ('nominated_subcontractor', 'domestic_subcontractor') and "participants"."specialism" in ('mep', 'facade', 'fit_out', 'civil', 'other')));--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_authority_kind_valid" CHECK ("participants"."authority_kind" is null or ("participants"."party_type" = 'authority' and "participants"."authority_kind" in ('municipality', 'civil_defence', 'utility', 'telecom', 'planning_or_free_zone', 'roads_transport', 'security_regulator', 'land_department', 'other')));--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_party_type_valid" CHECK ("participants"."party_type" in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant', 'main_contractor', 'enabling_contractor', 'nominated_subcontractor', 'domestic_subcontractor', 'supplier', 'manpower_agency', 'testing_lab', 'tpi_agency', 'commissioning_agent', 'hotel_operator', 'insurer_broker', 'bonding_bank', 'authority', 'master_developer', 'fm_operator'));--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_participant_is_user" CHECK ("project_members"."participant_access_mode" = 'user');--> statement-breakpoint
-- A record-only party has no login, so its attendance devices are managed by the project's main
-- contractor (RULINGS section 14). The API decides that in the policy; this is the database's own
-- check of the same rule, on every device enrolment and state change and every credential write made
-- by the runtime role. The acting organisation is `app.party_org_id`; without it the write is
-- refused. Ingest only advances `last_seq` and is not checked: a device authenticates, not an organisation.
-- Suspending and revoking work whatever the employer's participation status, so a suspended or removed
-- subcontractor's devices can still be stopped; everything else needs the employer to be active.
ALTER TABLE "attendance_ingest" ADD COLUMN "employer_inactive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE FUNCTION "attendance_device_acting_organisation"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  acting uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  device record;
  stops boolean;
BEGIN
  IF current_user <> 'pm_app' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'attendance_devices' THEN
    -- Everything but ingest's own two columns is a management write.
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'last_seq' - 'updated_at'
        = to_jsonb(OLD) - 'last_seq' - 'updated_at' THEN
      RETURN NEW;
    END IF;
    device := NEW;
    stops := TG_OP = 'UPDATE' AND NEW.status IN ('suspended', 'revoked');
  ELSE
    SELECT * INTO device FROM attendance_devices WHERE tenant_id = NEW.tenant_id AND id = NEW.device_id;
    stops := TG_OP = 'UPDATE' AND NEW.state = 'revoked';
  END IF;
  IF acting = device.owner_org_id THEN
    RETURN NEW;
  END IF;
  IF acting IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM participants AS main
       WHERE main.tenant_id = device.tenant_id AND main.project_id = device.project_id
         AND main.organisation_id = acting AND main.party_type = 'main_contractor'
         AND main.status = 'active' AND main.deleted_at IS NULL)
     AND EXISTS (
       SELECT 1 FROM participants AS employer
       WHERE employer.tenant_id = device.tenant_id AND employer.project_id = device.project_id
         AND employer.organisation_id = device.owner_org_id AND employer.access_mode = 'record_only'
         AND (stops OR (employer.status = 'active' AND employer.deleted_at IS NULL)))
     AND NOT EXISTS (
       SELECT 1 FROM participants AS employer
       WHERE employer.tenant_id = device.tenant_id AND employer.project_id = device.project_id
         AND employer.organisation_id = device.owner_org_id AND employer.access_mode <> 'record_only'
         AND employer.status = 'active' AND employer.deleted_at IS NULL)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the acting organisation may not manage this device'
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'attendance_device_acting_organisation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "attendance_devices_acting_organisation" BEFORE INSERT OR UPDATE ON "attendance_devices"
  FOR EACH ROW EXECUTE FUNCTION "attendance_device_acting_organisation"();--> statement-breakpoint
CREATE TRIGGER "attendance_device_credentials_acting_organisation" BEFORE INSERT OR UPDATE ON "attendance_device_credentials"
  FOR EACH ROW EXECUTE FUNCTION "attendance_device_acting_organisation"();--> statement-breakpoint
-- A record-only organisation (none of its party types takes a login) holds no membership. The services
-- check it with the organisation row locked; these triggers are the backstop for every other writer.
CREATE FUNCTION "organisation_is_record_only"(types text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public
AS $$
  SELECT types <@ ARRAY['nominated_subcontractor', 'domestic_subcontractor', 'supplier', 'manpower_agency',
    'authority', 'master_developer', 'fm_operator']::text[]
$$;--> statement-breakpoint
-- Both triggers rely on READ COMMITTED: after waiting for a row lock they must see what the other
-- writer committed. `isolation-level.test.ts` fails if any code asks for another level.
CREATE FUNCTION "membership_needs_login_organisation"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  types text[];
BEGIN
  IF NEW.deleted_at IS NULL THEN
    -- FOR SHARE: a concurrent change of the party types is waited for, then read as committed.
    SELECT party_types INTO types FROM organisations
      WHERE tenant_id = NEW.tenant_id AND id = NEW.organisation_id FOR SHARE;
    IF organisation_is_record_only(types) THEN
      RAISE EXCEPTION 'a record-only organisation has no users'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_organisation_takes_logins';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "memberships_organisation_takes_logins" BEFORE INSERT OR UPDATE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "membership_needs_login_organisation"();--> statement-breakpoint
CREATE FUNCTION "organisation_record_only_has_no_members"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF organisation_is_record_only(NEW.party_types) AND EXISTS (
    SELECT 1 FROM memberships
    WHERE tenant_id = NEW.tenant_id AND organisation_id = NEW.id AND deleted_at IS NULL)
  THEN
    RAISE EXCEPTION 'an organisation with users cannot become record-only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organisations_record_only_has_no_members';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "organisations_record_only_has_no_members" BEFORE UPDATE OF "party_types" ON "organisations"
  FOR EACH ROW EXECUTE FUNCTION "organisation_record_only_has_no_members"();
