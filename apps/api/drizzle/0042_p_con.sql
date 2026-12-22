-- P-CON-1: the contract header, its parties and its money (ADR-0005 Amendment 4,
-- docs/design/contracts-minimal.md, RULINGS §6 and §14).
--
-- `contract_party` existed since 0011 as a provisional table with no writer. Nothing but tests wrote
-- it, so a row in it means this database was filled by hand: stop rather than guess its role.
-- The table is under FORCE ROW LEVEL SECURITY, so its owner would see no row: lift it to look.
ALTER TABLE "contract_party" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.contract_party) THEN
    RAISE EXCEPTION 'contract_party holds rows that have no contract and no role; remove them before this migration';
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "contract_party" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE TABLE "contract" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "contract_form" text,
  "pricing_basis" text,
  "parent_contract_id" uuid,
  "reference" text NOT NULL,
  "title" text,
  "created_by_participant_id" uuid NOT NULL,
  "created_xid" xid8 DEFAULT pg_current_xact_id() NOT NULL,
  "is_primary" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "contract_tenant_id_id_uq" UNIQUE("tenant_id","id"),
  CONSTRAINT "contract_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
  CONSTRAINT "contract_tenant_id_kind_uq" UNIQUE("tenant_id","id","kind"),
  CONSTRAINT "contract_reference_uq" UNIQUE("tenant_id","project_id","reference"),
  CONSTRAINT "contract_kind_valid" CHECK ("contract"."kind" in ('main', 'subcontract', 'consultancy', 'supply', 'other')),
  CONSTRAINT "contract_form_valid" CHECK ("contract"."contract_form" in ('fidic_red', 'fidic_yellow', 'fidic_silver_epc', 'bespoke')),
  CONSTRAINT "contract_pricing_basis_valid" CHECK ("contract"."pricing_basis" in ('lump_sum', 'measured')),
  CONSTRAINT "contract_row_version_positive" CHECK ("contract"."row_version" >= 1)
);--> statement-breakpoint
ALTER TABLE "contract" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_parent_fk" FOREIGN KEY ("tenant_id","project_id","parent_contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_creator_fk" FOREIGN KEY ("tenant_id","project_id","created_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_primary_uq" ON "contract" USING btree ("tenant_id","project_id") WHERE "contract"."is_primary";--> statement-breakpoint

ALTER TABLE "contract_party" DROP CONSTRAINT "contract_party_uq";--> statement-breakpoint
ALTER TABLE "contract_party" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "contract_party" ADD COLUMN "role" text NOT NULL;--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_pk" PRIMARY KEY("tenant_id","contract_id","participant_id","role");--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_role_valid" CHECK ("contract_party"."role" in ('employer', 'contractor', 'engineer', 'pmc', 'pqs', 'administrator'));--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_participant_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_party_contracting_uq" ON "contract_party" USING btree ("tenant_id","contract_id","role") WHERE "contract_party"."role" in ('employer', 'contractor');--> statement-breakpoint

CREATE TABLE "contract_party_authority" (
  "tenant_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "contract_id" uuid NOT NULL,
  "participant_id" uuid NOT NULL,
  "role" text NOT NULL,
  "delegation_ref" uuid,
  "approval_limit_minor" bigint,
  CONSTRAINT "contract_party_authority_pk" PRIMARY KEY("tenant_id","contract_id","participant_id","role"),
  CONSTRAINT "contract_party_authority_role_valid" CHECK ("contract_party_authority"."role" in ('pmc', 'pqs')),
  CONSTRAINT "contract_party_authority_limit_not_negative" CHECK ("contract_party_authority"."approval_limit_minor" is null or "contract_party_authority"."approval_limit_minor" >= 0)
);--> statement-breakpoint
ALTER TABLE "contract_party_authority" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_party_authority" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_party_authority" ADD CONSTRAINT "contract_party_authority_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_party_authority" ADD CONSTRAINT "contract_party_authority_party_fk" FOREIGN KEY ("tenant_id","contract_id","participant_id","role") REFERENCES "public"."contract_party"("tenant_id","contract_id","participant_id","role") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_party_authority" ADD CONSTRAINT "contract_party_authority_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE TABLE "contract_commercial" (
  "tenant_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "contract_id" uuid NOT NULL,
  "currency" text NOT NULL,
  "contract_sum_minor" bigint NOT NULL,
  "contract_sum_aed_minor" bigint NOT NULL,
  "set_by_participant_id" uuid NOT NULL,
  "row_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "contract_commercial_pk" PRIMARY KEY("tenant_id","contract_id"),
  CONSTRAINT "contract_commercial_currency_valid" CHECK ("contract_commercial"."currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "contract_commercial_sums_not_negative" CHECK ("contract_commercial"."contract_sum_minor" >= 0 and "contract_commercial"."contract_sum_aed_minor" >= 0),
  CONSTRAINT "contract_commercial_aed_match" CHECK (case when "contract_commercial"."currency" = 'AED' then "contract_commercial"."contract_sum_aed_minor" = "contract_commercial"."contract_sum_minor" else true end)
);--> statement-breakpoint
ALTER TABLE "contract_commercial" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_commercial" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_commercial" ADD CONSTRAINT "contract_commercial_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_commercial" ADD CONSTRAINT "contract_commercial_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_commercial" ADD CONSTRAINT "contract_commercial_set_by_fk" FOREIGN KEY ("tenant_id","project_id","set_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE POLICY "tenant_project_scope" ON "contract" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_scope" ON "contract" AS PERMISSIVE FOR ALL TO "pm_contract_definer" USING ("contract"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_scope" ON "contract_party" AS PERMISSIVE FOR ALL TO "pm_contract_definer" USING ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_party_authority" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_party_authority"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party_authority"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_party_authority"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party_authority"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_scope" ON "contract_party_authority" AS PERMISSIVE FOR ALL TO "pm_contract_definer" USING ("contract_party_authority"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party_authority"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_party_authority"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party_authority"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_party_authority" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_party_authority"."tenant_id" and c.contract_id = "contract_party_authority"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_party_authority"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_party_authority"."tenant_id" and c.contract_id = "contract_party_authority"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_party_authority"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_update" ON "contract" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract"."tenant_id" and c.contract_id = "contract"."id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract"."tenant_id" and c.contract_id = "contract"."id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "contract_party_authority" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_party_authority"."tenant_id" and c.contract_id = "contract_party_authority"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_party_authority"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_party_authority"."tenant_id" and c.contract_id = "contract_party_authority"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_party_authority"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_commercial" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "contract_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_insert" ON "contract_commercial" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null) and "contract_commercial"."set_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_employer_update" ON "contract_commercial" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_commercial"."tenant_id" and c.contract_id = "contract_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null) and "contract_commercial"."set_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint

-- The header: who created it and in which transaction, what may hang under what, and which `main`
-- contract is the primary one. Runs as the caller, so row security applies to what it reads.
CREATE FUNCTION public.contract_stamp_creator() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_class       text;
  v_parent_kind text;
BEGIN
  IF v_caller IS NULL OR nullif(current_setting('app.tenant_id', true), '') IS NULL
     OR nullif(current_setting('app.project_id', true), '') IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required to create a contract'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  NEW.created_by_participant_id := v_caller;
  NEW.created_xid := pg_current_xact_id();
  SELECT pt.party_class INTO v_class FROM public.participants pt
   WHERE pt.id = v_caller AND pt.tenant_id = NEW.tenant_id AND pt.project_id = NEW.project_id
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only an active participant of the project may create a contract'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  IF NEW.parent_contract_id IS NULL THEN
    IF NEW.kind NOT IN ('main', 'consultancy', 'other') THEN
      RAISE EXCEPTION 'this contract kind needs a parent contract'
        USING ERRCODE = '23514', HINT = 'CONTRACT_PARENT_REQUIRED';
    END IF;
    IF v_class <> 'developer' THEN
      RAISE EXCEPTION 'only the owner tier may create a contract without a parent'
        USING ERRCODE = '42501', HINT = 'FORBIDDEN';
    END IF;
  ELSE
    SELECT p.kind INTO v_parent_kind FROM public.contract p
     WHERE p.id = NEW.parent_contract_id AND p.tenant_id = NEW.tenant_id
       AND p.project_id = NEW.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent contract not found in this project'
        USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
    END IF;
    -- A subcontractor has no login (L-061), so nobody can be the employer of a sub-subcontract.
    IF NEW.kind IN ('subcontract', 'supply') AND v_parent_kind = 'subcontract' THEN
      RAISE EXCEPTION 'a contract under a subcontract is not recorded'
        USING ERRCODE = '23514', HINT = 'CONTRACT_SUB_SUBCONTRACT_UNSUPPORTED';
    END IF;
    IF NOT ((NEW.kind IN ('subcontract', 'supply') AND v_parent_kind = 'main')
         OR (NEW.kind = 'consultancy' AND v_parent_kind IN ('main', 'consultancy'))) THEN
      RAISE EXCEPTION 'this contract kind cannot sit under that parent'
        USING ERRCODE = '23514', HINT = 'CONTRACT_PARENT_INVALID';
    END IF;
    PERFORM 1 FROM public.contract_party cp
     WHERE cp.tenant_id = NEW.tenant_id AND cp.contract_id = NEW.parent_contract_id
       AND cp.participant_id = v_caller AND cp.role = 'contractor';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'only the contractor party of the parent contract may create this contract'
        USING ERRCODE = '42501', HINT = 'FORBIDDEN';
    END IF;
  END IF;
  -- The first parentless `main` contract is primary and stays so (RULINGS §6). The lock makes two
  -- concurrent creations take turns; the partial unique index is the backstop.
  NEW.is_primary := false;
  IF NEW.kind = 'main' AND NEW.parent_contract_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('contract_primary:' || NEW.project_id::text, 0));
    NEW.is_primary := NOT EXISTS (
      SELECT 1 FROM public.contract c
       WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id AND c.is_primary);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER contract_stamp BEFORE INSERT ON public.contract
  FOR EACH ROW EXECUTE FUNCTION public.contract_stamp_creator();--> statement-breakpoint

CREATE FUNCTION public.contract_creator_immutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.parent_contract_id IS DISTINCT FROM OLD.parent_contract_id
     OR NEW.created_by_participant_id IS DISTINCT FROM OLD.created_by_participant_id
     OR NEW.created_xid IS DISTINCT FROM OLD.created_xid
     OR NEW.is_primary IS DISTINCT FROM OLD.is_primary
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'contract identity, kind and creator columns are immutable'
      USING ERRCODE = '23514', HINT = 'CONTRACT_COLUMN_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER contract_immutable BEFORE UPDATE ON public.contract
  FOR EACH ROW EXECUTE FUNCTION public.contract_creator_immutable();--> statement-breakpoint

-- At commit every contract has an employer and a contractor. SECURITY DEFINER so that it sees the
-- rows whatever the writer may see. It reads under the writer's scope, so a row written outside
-- that scope is refused instead of passing unchecked.
CREATE FUNCTION public.contract_requires_parties() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_row         record;
  v_contract_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := OLD;
  ELSE
    v_row := NEW;
  END IF;
  IF v_row.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR v_row.project_id IS DISTINCT FROM nullif(current_setting('app.project_id', true), '')::uuid THEN
    RAISE EXCEPTION 'a contract is written under the scope of its own project'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  IF TG_TABLE_NAME = 'contract' THEN
    v_contract_id := v_row.id;
  ELSE
    v_contract_id := v_row.contract_id;
  END IF;
  -- A contract deleted in this transaction needs no parties.
  PERFORM 1 FROM public.contract c WHERE c.id = v_contract_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NOT (EXISTS (SELECT 1 FROM public.contract_party cp
                   WHERE cp.contract_id = v_contract_id AND cp.role = 'employer')
      AND EXISTS (SELECT 1 FROM public.contract_party cp
                   WHERE cp.contract_id = v_contract_id AND cp.role = 'contractor')) THEN
    RAISE EXCEPTION 'a contract needs an employer and a contractor'
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTIES_REQUIRED';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER contract_needs_parties
  AFTER INSERT ON public.contract
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.contract_requires_parties();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER contract_party_needs_parties
  AFTER INSERT OR UPDATE OR DELETE ON public.contract_party
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.contract_requires_parties();--> statement-breakpoint

-- The only writers of parties and delegations. Only the employer side, or the transaction that
-- created the contract, may call them with effect. No tenant argument; ids and role come back for
-- the caller's audit event.
CREATE FUNCTION public.add_contract_party(p_contract_id uuid, p_participant_id uuid, p_role text)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id   uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id  uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator     uuid;
  v_created_xid xid8;
  v_kind        text;
  v_parent      uuid;
  v_class       text;
  v_access_mode text;
  v_class_fits  boolean;
  v_is_creator  boolean;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  IF p_role IS NULL OR p_role NOT IN
       ('employer', 'contractor', 'engineer', 'pmc', 'pqs', 'administrator') THEN
    RAISE EXCEPTION 'invalid contract role'
      USING ERRCODE = '22023', HINT = 'CONTRACT_ROLE_INVALID';
  END IF;
  SELECT c.created_by_participant_id, c.created_xid, c.kind, c.parent_contract_id
    INTO v_creator, v_created_xid, v_kind, v_parent
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  v_is_creator := (v_creator = v_caller AND v_created_xid = pg_current_xact_id());
  -- The caller is checked before the target, so a stranger learns nothing about participants.
  PERFORM 1 FROM public.participants pt
   WHERE pt.id = v_caller AND pt.tenant_id = v_tenant_id AND pt.project_id = v_project_id
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND OR NOT (v_is_creator OR EXISTS (
       SELECT 1 FROM public.contract_party cp
        WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
          AND cp.participant_id = v_caller AND cp.role = 'employer')) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may add parties'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  SELECT pt.party_class, pt.access_mode INTO v_class, v_access_mode FROM public.participants pt
   WHERE pt.id = p_participant_id AND pt.tenant_id = v_tenant_id AND pt.project_id = v_project_id
     AND pt.status <> 'removed' AND pt.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'participant not in project'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  -- A record-only organisation has no login: it can be the contractor of a contract, so that its
  -- appointment is on record, and nothing else (L-061, RULINGS §14).
  IF v_access_mode = 'record_only' AND p_role <> 'contractor' THEN
    RAISE EXCEPTION 'an organisation with no login cannot hold this contract role'
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTY_RECORD_ONLY';
  END IF;
  -- On a contract with a parent a developer is never a party, and a consultant only on a
  -- consultancy: subcontract and supply money stays hidden from them by construction.
  IF v_parent IS NOT NULL
     AND (v_class = 'developer' OR (v_class = 'consultant' AND v_kind <> 'consultancy')) THEN
    RAISE EXCEPTION 'this party class cannot be a party on this contract'
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTY_CLASS_BARRED';
  END IF;
  IF p_role = 'employer' THEN
    v_class_fits := CASE v_kind
      WHEN 'main'        THEN v_class = 'developer'
      WHEN 'consultancy' THEN CASE WHEN v_parent IS NULL THEN v_class = 'developer'
                                   ELSE v_class IN ('consultant', 'contractor') END
      WHEN 'subcontract' THEN v_class = 'contractor'
      WHEN 'supply'      THEN v_class = 'contractor'
      ELSE true END;
  ELSIF p_role = 'contractor' THEN
    v_class_fits := CASE v_kind
      WHEN 'main'        THEN v_class = 'contractor'
      WHEN 'consultancy' THEN v_class = 'consultant'
      WHEN 'subcontract' THEN v_class = 'subcontractor'
      WHEN 'supply'      THEN v_class = 'supplier'
      ELSE true END;
  ELSE
    v_class_fits := true;
  END IF;
  IF NOT v_class_fits THEN
    RAISE EXCEPTION 'the party class does not match the contract kind'
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTY_CLASS_MISMATCH';
  END IF;
  IF p_role IN ('employer', 'contractor') THEN
    IF NOT v_is_creator THEN
      RAISE EXCEPTION 'contracting roles are fixed when the contract is created'
        USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_FIXED';
    END IF;
    IF p_role = 'employer' AND v_parent IS NOT NULL AND p_participant_id <> v_caller THEN
      PERFORM 1 FROM public.contract_party cp
       WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = v_parent
         AND cp.participant_id = p_participant_id AND cp.role = 'contractor';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'the employer of a child contract is its creator or the parent contractor'
          USING ERRCODE = '23514', HINT = 'CONTRACT_EMPLOYER_INVALID';
      END IF;
    END IF;
    PERFORM 1 FROM public.contract_party cp
     WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
       AND cp.participant_id = p_participant_id AND cp.role IN ('employer', 'contractor');
    IF FOUND THEN
      RAISE EXCEPTION 'one participant cannot hold both contracting roles on a contract'
        USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_CONFLICT';
    END IF;
  END IF;
  INSERT INTO public.contract_party (tenant_id, project_id, contract_id, participant_id, role)
  VALUES (v_tenant_id, v_project_id, p_contract_id, p_participant_id, p_role);
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'by', v_caller);
END $$;--> statement-breakpoint

CREATE FUNCTION public.remove_contract_party(p_contract_id uuid, p_participant_id uuid, p_role text)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id   uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id  uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator     uuid;
  v_created_xid xid8;
  v_is_creator  boolean;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  SELECT c.created_by_participant_id, c.created_xid INTO v_creator, v_created_xid
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  v_is_creator := (v_creator = v_caller AND v_created_xid = pg_current_xact_id());
  PERFORM 1 FROM public.participants pt
   WHERE pt.id = v_caller AND pt.tenant_id = v_tenant_id AND pt.project_id = v_project_id
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND OR NOT (v_is_creator OR EXISTS (
       SELECT 1 FROM public.contract_party cp
        WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
          AND cp.participant_id = v_caller AND cp.role = 'employer')) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may remove parties'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  IF p_role IN ('employer', 'contractor') AND NOT v_is_creator THEN
    RAISE EXCEPTION 'contracting roles are fixed when the contract is created'
      USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_FIXED';
  END IF;
  DELETE FROM public.contract_party cp
   WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
     AND cp.participant_id = p_participant_id AND cp.role = p_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract party not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'by', v_caller);
END $$;--> statement-breakpoint

-- Returns ids and role only: the limit is money and never goes into an audit payload or an event.
CREATE FUNCTION public.set_contract_party_authority(
    p_contract_id uuid, p_participant_id uuid, p_role text,
    p_delegation_ref uuid, p_approval_limit_minor bigint)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id   uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id  uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator     uuid;
  v_created_xid xid8;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('pmc', 'pqs') THEN
    RAISE EXCEPTION 'invalid delegated role'
      USING ERRCODE = '22023', HINT = 'CONTRACT_ROLE_INVALID';
  END IF;
  SELECT c.created_by_participant_id, c.created_xid INTO v_creator, v_created_xid
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  PERFORM 1 FROM public.participants pt
   WHERE pt.id = v_caller AND pt.tenant_id = v_tenant_id AND pt.project_id = v_project_id
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND OR NOT ((v_creator = v_caller AND v_created_xid = pg_current_xact_id()) OR EXISTS (
       SELECT 1 FROM public.contract_party cp
        WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
          AND cp.participant_id = v_caller AND cp.role = 'employer')) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may set a delegation'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  PERFORM 1 FROM public.contract_party cp
   WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
     AND cp.participant_id = p_participant_id AND cp.role = p_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'participant does not hold that role on the contract'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  INSERT INTO public.contract_party_authority
         (tenant_id, project_id, contract_id, participant_id, role, delegation_ref, approval_limit_minor)
  VALUES (v_tenant_id, v_project_id, p_contract_id, p_participant_id, p_role,
          p_delegation_ref, p_approval_limit_minor)
  ON CONFLICT (tenant_id, contract_id, participant_id, role)
  DO UPDATE SET delegation_ref = EXCLUDED.delegation_ref,
                approval_limit_minor = EXCLUDED.approval_limit_minor;
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'by', v_caller);
END $$;--> statement-breakpoint

GRANT SELECT, INSERT ON "contract" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("reference", "title", "contract_form", "pricing_basis", "row_version") ON "contract" TO "pm_app";--> statement-breakpoint
GRANT SELECT ON "contract_party_authority" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "contract_commercial" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "contract_sum_minor", "contract_sum_aed_minor", "set_by_participant_id", "row_version", "updated_at") ON "contract_commercial" TO "pm_app";--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO "pm_contract_definer";--> statement-breakpoint
GRANT SELECT ON "contract", "participants" TO "pm_contract_definer";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "contract_party" TO "pm_contract_definer";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "contract_party_authority" TO "pm_contract_definer";--> statement-breakpoint

REVOKE ALL ON FUNCTION public.contract_stamp_creator() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contract_creator_immutable() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contract_requires_parties() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.add_contract_party(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.remove_contract_party(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.set_contract_party_authority(uuid, uuid, text, uuid, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.add_contract_party(uuid, uuid, text) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.remove_contract_party(uuid, uuid, text) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.set_contract_party_authority(uuid, uuid, text, uuid, bigint) TO "pm_app";--> statement-breakpoint

-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_contract_definer";--> statement-breakpoint
ALTER FUNCTION public.contract_requires_parties() OWNER TO "pm_contract_definer";--> statement-breakpoint
ALTER FUNCTION public.add_contract_party(uuid, uuid, text) OWNER TO "pm_contract_definer";--> statement-breakpoint
ALTER FUNCTION public.remove_contract_party(uuid, uuid, text) OWNER TO "pm_contract_definer";--> statement-breakpoint
ALTER FUNCTION public.set_contract_party_authority(uuid, uuid, text, uuid, bigint) OWNER TO "pm_contract_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_contract_definer";--> statement-breakpoint
-- Writing needs an active participant: a suspended party only reads. A system job says so in
-- app.system_writer, so that what falls due still happens. It does not widen what a row check reads.
CREATE FUNCTION "public"."con_caller_may_write"() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT coalesce(nullif(current_setting('app.system_writer', true), '') = 'workflow_timer', false)
		OR EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND p.id = nullif(current_setting('app.participant_id', true), '')::uuid
				AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
		)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."con_caller_may_write"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."con_caller_may_write"() TO "pm_app";--> statement-breakpoint
-- A removed party loses its contract-restricted workflow rows although its membership row stays.
-- Each table is altered first so that the schema snapshot check knows this draft changes it.
ALTER TABLE "con_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "con_contract_party" ON "con_workflow_instance" USING (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_instance"."tenant_id" and cp.contract_id = "con_workflow_instance"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_instance"."tenant_id" and cp.contract_id = "con_workflow_instance"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) and (select public.con_caller_may_write()));--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "con_contract_party" ON "con_workflow_step" USING (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_step"."tenant_id" and cp.contract_id = "con_workflow_step"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_step"."tenant_id" and cp.contract_id = "con_workflow_step"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) and (select public.con_caller_may_write()));--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "con_contract_party" ON "con_workflow_decision" USING (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_decision"."tenant_id" and cp.contract_id = "con_workflow_decision"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_decision"."tenant_id" and cp.contract_id = "con_workflow_decision"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) and (select public.con_caller_may_write()));--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "con_contract_party" ON "con_workflow_timer" USING (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_timer"."tenant_id" and cp.contract_id = "con_workflow_timer"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_workflow_timer"."tenant_id" and cp.contract_id = "con_workflow_timer"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) and (select public.con_caller_may_write()));--> statement-breakpoint
ALTER TABLE "con_work_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "con_contract_party" ON "con_work_item" USING ("con_work_item"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = "con_work_item"."tenant_id" and cp.contract_id = "con_work_item"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
