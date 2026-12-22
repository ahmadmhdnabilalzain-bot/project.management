-- P-CON-2 step 5: the contract-date ledger (variations section 6.3a, contracts design section 3.4)
-- and a unique index that holds a contract reference one in any letter case.
--
-- Rollback: drop table contract_date_entries, function contract_date_entries_guard() and index
-- contract_reference_folded_uq. No existing row changes. The migration stops, changing nothing and
-- naming the contracts by id, if two references of a project differ only in case.
CREATE TABLE "contract_date_entries" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_kind" text DEFAULT 'main' NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"date_before" date,
	"date_after" date NOT NULL,
	"days_delta" integer NOT NULL,
	"corrects_seq" integer,
	"date_stated" date,
	"eot_claim_id" uuid,
	"reason" text NOT NULL,
	"entered_by_participant_id" uuid NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_date_entries_pk" PRIMARY KEY("tenant_id","contract_id","seq"),
	CONSTRAINT "contract_date_entries_main_only" CHECK ("contract_date_entries"."contract_kind" = 'main'),
	CONSTRAINT "contract_date_entries_kind_valid" CHECK ("contract_date_entries"."kind" in ('initial', 'eot_accepted', 'correction')),
	CONSTRAINT "contract_date_entries_first_is_initial" CHECK (("contract_date_entries"."seq" = 1) = ("contract_date_entries"."kind" = 'initial') and ("contract_date_entries"."seq" = 1) = ("contract_date_entries"."date_before" is null)),
	CONSTRAINT "contract_date_entries_days_match" CHECK ("contract_date_entries"."days_delta" = coalesce("contract_date_entries"."date_after" - "contract_date_entries"."date_before", 0)),
	CONSTRAINT "contract_date_entries_correction_names_entry" CHECK (("contract_date_entries"."kind" = 'correction') = ("contract_date_entries"."corrects_seq" is not null) and ("contract_date_entries"."corrects_seq" is null or "contract_date_entries"."corrects_seq" < "contract_date_entries"."seq")),
	CONSTRAINT "contract_date_entries_eot_has_claim" CHECK (("contract_date_entries"."kind" = 'eot_accepted') = ("contract_date_entries"."eot_claim_id" is not null) and ("contract_date_entries"."kind" <> 'eot_accepted' or "contract_date_entries"."days_delta" > 0)),
	CONSTRAINT "contract_date_entries_correction_states_date" CHECK (("contract_date_entries"."kind" = 'correction') = ("contract_date_entries"."date_stated" is not null)),
	CONSTRAINT "contract_date_entries_dates_in_range" CHECK ("contract_date_entries"."date_after" between '2000-01-01' and '2100-12-31' and ("contract_date_entries"."date_stated" is null or "contract_date_entries"."date_stated" between '2000-01-01' and '2100-12-31')),
	CONSTRAINT "contract_date_entries_reason_not_blank" CHECK (length(btrim("contract_date_entries"."reason")) > 0)
);
--> statement-breakpoint
ALTER TABLE "contract_date_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_date_entries" ADD CONSTRAINT "contract_date_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_date_entries" ADD CONSTRAINT "contract_date_entries_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_date_entries" ADD CONSTRAINT "contract_date_entries_main_fk" FOREIGN KEY ("tenant_id","contract_id","contract_kind") REFERENCES "public"."contract"("tenant_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_date_entries" ADD CONSTRAINT "contract_date_entries_corrects_fk" FOREIGN KEY ("tenant_id","contract_id","corrects_seq") REFERENCES "public"."contract_date_entries"("tenant_id","contract_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_date_entries" ADD CONSTRAINT "contract_date_entries_entered_by_fk" FOREIGN KEY ("tenant_id","project_id","entered_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- References that differ only in case stop the migration: nothing is renamed for anyone. The owner
-- of the table reads it only with FORCE lifted; a failure rolls that back with the rest.
ALTER TABLE "contract" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  v_clashes text;
BEGIN
  SELECT string_agg(ids, '; ') INTO v_clashes FROM (
    SELECT string_agg(id::text, ', ' ORDER BY id) AS ids FROM public.contract
     GROUP BY tenant_id, project_id, upper(reference) HAVING count(*) > 1) AS clash;
  IF v_clashes IS NOT NULL THEN
    RAISE EXCEPTION 'contract references differ only in letter case'
      USING ERRCODE = '23505', HINT = 'Rename one of each group, then migrate again. Contract ids: ' || v_clashes;
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_date_entries_eot_claim_uq" ON "contract_date_entries" USING btree ("tenant_id","eot_claim_id") WHERE "contract_date_entries"."eot_claim_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_reference_folded_uq" ON "contract" USING btree ("tenant_id","project_id",upper("reference"));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_date_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_date_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_date_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_date_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_date_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "contract_date_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("contract_date_entries"."entered_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = "contract_date_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from contract_party c where c.tenant_id = "contract_date_entries"."tenant_id" and c.contract_id = "contract_date_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));
--> statement-breakpoint
ALTER TABLE "contract_date_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The draft changes this table (the folded index): named so that the schema check knows.
ALTER TABLE "contract" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- The history never changes, its chain has no gap, and a contract that is over takes no new date.
-- A contract is over when its employer or its contractor no longer takes part in the project. Runs
-- as the caller, so row security applies to what it reads.
CREATE FUNCTION public.contract_date_entries_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_seq  integer;
  v_date date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a contract date entry is never changed or deleted'
      USING ERRCODE = '23514', HINT = 'CONTRACT_COLUMN_IMMUTABLE';
  END IF;
  -- The employer records and corrects a date. An accepted extension comes from the employer or the
  -- engineer of the contract. Nobody else grants time, the contractor least of all.
  IF NOT EXISTS (
    SELECT 1 FROM public.contract_party c
     WHERE c.tenant_id = NEW.tenant_id AND c.contract_id = NEW.contract_id
       AND c.participant_id = NEW.entered_by_participant_id
       AND (c.role = 'employer' OR (NEW.kind = 'eot_accepted' AND c.role = 'engineer'))) THEN
    RAISE EXCEPTION 'this company records no completion date of this contract'
      USING ERRCODE = '42501';
  END IF;
  -- One appender at a time for a contract, whatever the writer locked before.
  PERFORM pg_advisory_xact_lock(hashtextextended('contract-dates:' || NEW.contract_id::text, 0));
  -- A removal of the employer or the contractor waits for this entry, or this entry sees it.
  PERFORM 1 FROM public.participants p
     JOIN public.contract_party c ON c.tenant_id = p.tenant_id AND c.participant_id = p.id
    WHERE c.tenant_id = NEW.tenant_id AND c.contract_id = NEW.contract_id
      AND c.role IN ('employer', 'contractor')
    ORDER BY p.id
      FOR SHARE OF p;
  IF EXISTS (
    SELECT 1 FROM (VALUES ('employer'), ('contractor')) AS side (role)
     WHERE NOT EXISTS (
       SELECT 1 FROM public.contract_party c
         JOIN public.participants p ON p.tenant_id = c.tenant_id AND p.id = c.participant_id
        WHERE c.tenant_id = NEW.tenant_id AND c.contract_id = NEW.contract_id
          AND c.role = side.role AND p.status <> 'removed' AND p.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'a contract that is over takes no new date'
      USING ERRCODE = '23514', HINT = 'CONTRACT_TERMINATED';
  END IF;
  SELECT e.seq, e.date_after INTO v_seq, v_date FROM public.contract_date_entries e
   WHERE e.tenant_id = NEW.tenant_id AND e.contract_id = NEW.contract_id
   ORDER BY e.seq DESC LIMIT 1;
  IF NEW.seq IS DISTINCT FROM coalesce(v_seq, 0) + 1 OR NEW.date_before IS DISTINCT FROM v_date THEN
    RAISE EXCEPTION 'an entry continues the latest one'
      USING ERRCODE = '40001';
  END IF;
  IF NEW.kind = 'correction' AND NEW.corrects_seq IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.contract_date_entries e
     WHERE e.tenant_id = NEW.tenant_id AND e.contract_id = NEW.contract_id
       AND e.seq = NEW.corrects_seq AND e.kind <> 'correction') THEN
    RAISE EXCEPTION 'a correction names the first date or an accepted extension'
      USING ERRCODE = '23514', HINT = 'CONTRACT_DATE_CORRECTION_INVALID';
  END IF;
  NEW.entered_at := now();
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contract_date_entries_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER contract_date_entries_guard BEFORE INSERT OR UPDATE OR DELETE
  ON public.contract_date_entries
  FOR EACH ROW EXECUTE FUNCTION public.contract_date_entries_guard();--> statement-breakpoint
GRANT SELECT, INSERT ON "contract_date_entries" TO "pm_app";
