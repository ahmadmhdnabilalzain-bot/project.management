-- P-PAYRUN: a pay run and its lines (design payroll.md sections 9 and 12). Additive: two tables,
-- both private to the employing company, and one unique key on person_record.
-- Rollback: revert the code and leave the tables; nothing else reads them. To remove them, drop
-- pay_line, pay_run, the two functions and person_record_worker_key.
CREATE TABLE "pay_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"status" text NOT NULL,
	"sealed" "bytea" NOT NULL,
	CONSTRAINT "pay_line_run_worker_unique" UNIQUE("tenant_id","run_id","worker_id"),
	CONSTRAINT "pay_line_own_employee" CHECK ("pay_line"."employer_org_id" = "pay_line"."owner_org_id"),
	CONSTRAINT "pay_line_status_valid" CHECK ("pay_line"."status" in ('ready', 'blocked')),
	CONSTRAINT "pay_line_sealed_size" CHECK (octet_length("pay_line"."sealed") between 30 and 70000)
);
--> statement-breakpoint
ALTER TABLE "pay_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_line" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pay_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"month" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"rule_packs" jsonb NOT NULL,
	"rules_verified" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pay_run_holder_key" UNIQUE("tenant_id","owner_org_id","id"),
	CONSTRAINT "pay_run_month_unique" UNIQUE("tenant_id","owner_org_id","month"),
	CONSTRAINT "pay_run_month_first_day" CHECK (extract(day from "pay_run"."month") = 1),
	CONSTRAINT "pay_run_status_valid" CHECK ("pay_run"."status" in ('draft', 'calculated', 'in_review', 'approved', 'submitted', 'accepted', 'closed')),
	CONSTRAINT "pay_run_rule_packs_valid" CHECK (jsonb_typeof("pay_run"."rule_packs") = 'array' and jsonb_array_length("pay_run"."rule_packs") > 0)
);
--> statement-breakpoint
ALTER TABLE "pay_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_run" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_record" ADD CONSTRAINT "person_record_worker_key" UNIQUE("tenant_id","owner_org_id","employer_org_id","worker_id","id");--> statement-breakpoint
ALTER TABLE "pay_line" ADD CONSTRAINT "pay_line_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_line" ADD CONSTRAINT "pay_line_run_fk" FOREIGN KEY ("tenant_id","owner_org_id","run_id") REFERENCES "public"."pay_run"("tenant_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_line" ADD CONSTRAINT "pay_line_person_fk" FOREIGN KEY ("tenant_id","owner_org_id","employer_org_id","worker_id","person_id") REFERENCES "public"."person_record"("tenant_id","owner_org_id","employer_org_id","worker_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_run" ADD CONSTRAINT "pay_run_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_run" ADD CONSTRAINT "pay_run_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pay_line_run_idx" ON "pay_line" USING btree ("tenant_id","owner_org_id","run_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_line" AS PERMISSIVE FOR ALL TO "pm_app" USING ("pay_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("pay_line"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "pay_line" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("pay_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("pay_line"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_run" AS PERMISSIVE FOR ALL TO "pm_app" USING ("pay_run"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("pay_run"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "pay_run" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("pay_run"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("pay_run"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
-- A line is replaced, never edited; a run is never deleted, and its owner and month never change.
GRANT SELECT, INSERT, DELETE ON "pay_line" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "pay_run" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "rule_packs", "rules_verified", "updated_at", "updated_by", "row_version") ON "pay_run" TO "pm_app";--> statement-breakpoint
-- A run starts as a draft and moves only as the design's diagram allows, so nothing frozen comes
-- open again by a side door. The rules behind its figures change only while they may be worked out
-- again. Who may take each step is the business of the slices that add the steps.
CREATE FUNCTION "public"."pay_run_rules"() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status <> 'draft' THEN
			RAISE EXCEPTION 'a pay run starts as a draft' USING ERRCODE = '23514', CONSTRAINT = 'pay_run_starts_draft';
		END IF;
	ELSIF OLD.status = 'closed' THEN
		RAISE EXCEPTION 'a closed pay run never changes' USING ERRCODE = '23514', CONSTRAINT = 'pay_run_closed';
	ELSIF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
		('draft', 'calculated'),
		('calculated', 'in_review'),
		('in_review', 'calculated'),
		('in_review', 'approved'),
		('approved', 'submitted'),
		('submitted', 'accepted'),
		('submitted', 'calculated'),
		('accepted', 'closed')
	) THEN
		RAISE EXCEPTION 'a pay run does not take that step' USING ERRCODE = '23514', CONSTRAINT = 'pay_run_step';
	ELSIF NOT (OLD.status IN ('draft', 'calculated') AND NEW.status IN ('draft', 'calculated'))
		AND (NEW.rule_packs IS DISTINCT FROM OLD.rule_packs OR NEW.rules_verified IS DISTINCT FROM OLD.rules_verified) THEN
		RAISE EXCEPTION 'the rules of this pay run are frozen' USING ERRCODE = '23514', CONSTRAINT = 'pay_run_frozen';
	END IF;
	RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "pay_run_rules" BEFORE INSERT OR UPDATE ON "pay_run"
FOR EACH ROW EXECUTE FUNCTION "public"."pay_run_rules"();--> statement-breakpoint
-- Lines are written and taken away only while the run may be worked out again. The lock on the run
-- holds a change of its state back until the lines are in.
CREATE FUNCTION "public"."pay_line_rules"() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
	line record;
	run_status text;
BEGIN
	IF TG_OP = 'DELETE' THEN
		line := OLD;
	ELSE
		line := NEW;
	END IF;
	SELECT r.status INTO run_status FROM public.pay_run r
		WHERE r.tenant_id = line.tenant_id AND r.owner_org_id = line.owner_org_id AND r.id = line.run_id
		FOR SHARE;
	IF run_status IS NULL OR run_status NOT IN ('draft', 'calculated') THEN
		RAISE EXCEPTION 'the lines of this pay run are frozen' USING ERRCODE = '23514', CONSTRAINT = 'pay_line_frozen';
	END IF;
	RETURN line;
END
$$;--> statement-breakpoint
CREATE TRIGGER "pay_line_rules" BEFORE INSERT OR DELETE ON "pay_line"
FOR EACH ROW EXECUTE FUNCTION "public"."pay_line_rules"();
