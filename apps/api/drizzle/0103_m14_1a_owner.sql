-- M14-1a (tender design 4.2 and 4.4): the owner's tenders. A main-contract or MEP tender is run by
-- the lead consultant for the developer, so it has an employer and no parent contract. Additive:
-- one nullable column, two CHECKs that every existing row (kind subcontract) already satisfies.
-- Rollback: revert the code; owner tenders, if any were drafted, stay and stay hidden from
-- everybody who is not on them.
ALTER TABLE "tenders" ALTER COLUMN "parent_contract_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tenders" ADD COLUMN "employer_participant_id" uuid;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_employer_fk" FOREIGN KEY ("tenant_id","project_id","employer_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" DROP CONSTRAINT "tenders_kind_valid";--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_kind_valid" CHECK ("tenders"."kind" in ('main_contract', 'mep_contract', 'subcontract'));--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_parent_contract_by_kind" CHECK (("tenders"."kind" = 'subcontract') = ("tenders"."parent_contract_id" is not null));--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_employer_by_kind" CHECK (("tenders"."kind" = 'subcontract') = ("tenders"."employer_participant_id" is null));--> statement-breakpoint

-- Who may create one, by kind. Runs as the caller, so row security applies to what it reads.
CREATE OR REPLACE FUNCTION public.tenders_check_runner() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
BEGIN
  IF v_caller IS NULL OR nullif(current_setting('app.tenant_id', true), '')::uuid IS NULL
     OR nullif(current_setting('app.project_id', true), '')::uuid IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required to create a tender'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  PERFORM 1 FROM public.participants pt
   WHERE pt.tenant_id = NEW.tenant_id AND pt.project_id = NEW.project_id AND pt.id = v_caller
     AND pt.party_type = CASE WHEN NEW.kind = 'subcontract' THEN 'main_contractor'
                              ELSE 'lead_consultant' END
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND THEN
    IF NEW.kind = 'subcontract' THEN
      RAISE EXCEPTION 'only an active main contractor runs a subcontract tender'
        USING ERRCODE = '42501', HINT = 'FORBIDDEN';
    END IF;
    RAISE EXCEPTION 'only the active lead consultant runs an owner tender'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;

  IF NEW.kind = 'subcontract' THEN
    PERFORM 1 FROM public.contract c
      JOIN public.contract_party cp
        ON cp.tenant_id = c.tenant_id AND cp.contract_id = c.id AND cp.role = 'contractor'
     WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id
       AND c.id = NEW.parent_contract_id AND c.kind = 'main' AND cp.participant_id = v_caller;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the parent must be a main contract on which the caller is the contractor'
        USING ERRCODE = '23514', HINT = 'TENDER_PARENT_INVALID';
    END IF;
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.participants pt
   WHERE pt.tenant_id = NEW.tenant_id AND pt.project_id = NEW.project_id
     AND pt.id = NEW.employer_participant_id AND pt.party_type = 'developer'
     AND pt.status = 'active' AND pt.access_mode = 'user' AND pt.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the employer of an owner tender is an active developer of the project'
      USING ERRCODE = '23514', HINT = 'TENDER_EMPLOYER_INVALID';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint

-- Still the only writer of tender_party: the creator runs it; the employer is the developer of an
-- owner tender and the creator itself of a subcontract tender.
CREATE OR REPLACE FUNCTION public.tenders_add_parties() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
BEGIN
  INSERT INTO public.tender_party (tenant_id, project_id, tender_id, participant_id, role)
  VALUES (NEW.tenant_id, NEW.project_id, NEW.id,
          coalesce(NEW.employer_participant_id, v_caller), 'employer'),
         (NEW.tenant_id, NEW.project_id, NEW.id, v_caller, 'runner');
  RETURN NULL;
END $$;
