-- P-NUM (spec 02 section 4.2, AC-45): versioned number patterns per project and record series, one
-- counter per sequence scope, and a register of every number. A pattern may change at any time and
-- applies to new numbers only. After the first number the sequence scope stays and the counter
-- never goes back. A change takes the lock of its (tenant, project, series) exclusively and every
-- issue shares it, so a number is made by exactly one stored version while the counters of one
-- series do not wait for each other. A number is unique in its project whatever the series or case.
-- Rollback/restore: before any number is issued through this migration, drop the triggers,
-- functions, the two new tables and `scope_key`, and restore the three-column primary key. After
-- that, restore the pre-migration backup instead.

ALTER TABLE "record_number_counter" ADD COLUMN "scope_key" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "record_number_counter" ADD CONSTRAINT "record_number_counter_scope_key_valid" CHECK ("record_number_counter"."scope_key" ~ '^[A-Z0-9|]{0,40}$');
--> statement-breakpoint
ALTER TABLE "record_number_counter" DROP CONSTRAINT "record_number_counter_pk";
--> statement-breakpoint
ALTER TABLE "record_number_counter" ADD CONSTRAINT "record_number_counter_pk" PRIMARY KEY("tenant_id","project_id","series","scope_key");
--> statement-breakpoint
CREATE TABLE "record_numbering_scheme" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"series" text NOT NULL,
	"pattern" text NOT NULL,
	"sequence_scope" text NOT NULL,
	"version" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_numbering_scheme_version_uq" UNIQUE("tenant_id","project_id","series","version"),
	CONSTRAINT "record_numbering_scheme_version_positive" CHECK ("record_numbering_scheme"."version" >= 1),
	CONSTRAINT "record_numbering_scheme_reason_length" CHECK (char_length("record_numbering_scheme"."reason") between 1 and 500),
	CONSTRAINT "record_numbering_scheme_series_valid" CHECK ("record_numbering_scheme"."series" ~ '^[A-Z][A-Z0-9]{1,9}$'),
	CONSTRAINT "record_numbering_scheme_pattern_valid" CHECK ("record_numbering_scheme"."pattern" ~ '^[A-Z0-9_./{}:-]{1,64}$'),
	CONSTRAINT "record_numbering_scheme_scope_valid" CHECK ("record_numbering_scheme"."sequence_scope" in ('project_type', 'project_type_discipline', 'originator_org'))
);
--> statement-breakpoint
ALTER TABLE "record_numbering_scheme" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_numbering_scheme" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_numbering_scheme" ADD CONSTRAINT "record_numbering_scheme_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "record_numbering_scheme" ADD CONSTRAINT "record_numbering_scheme_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "record_numbering_scheme" AS PERMISSIVE FOR ALL TO "pm_app" USING ("record_numbering_scheme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_numbering_scheme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("record_numbering_scheme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_numbering_scheme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "record_numbering_scheme" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "record_number_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"series" text NOT NULL,
	"number" text NOT NULL,
	"sequence_value" bigint,
	"scheme_version" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_number_issue_series_valid" CHECK ("record_number_issue"."series" ~ '^[A-Z][A-Z0-9]{1,9}$'),
	CONSTRAINT "record_number_issue_number_length" CHECK (char_length("record_number_issue"."number") between 1 and 200),
	CONSTRAINT "record_number_issue_origin_complete" CHECK (("record_number_issue"."sequence_value" is null) = ("record_number_issue"."scheme_version" is null))
);
--> statement-breakpoint
ALTER TABLE "record_number_issue" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_number_issue" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_number_issue" ADD CONSTRAINT "record_number_issue_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "record_number_issue" ADD CONSTRAINT "record_number_issue_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "record_number_issue" AS PERMISSIVE FOR ALL TO "pm_app" USING ("record_number_issue"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_number_issue"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("record_number_issue"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_number_issue"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "record_number_issue" TO "pm_app";
--> statement-breakpoint
CREATE UNIQUE INDEX "record_number_issue_number_uq" ON "record_number_issue" ("tenant_id", "project_id", upper("number"));
--> statement-breakpoint
-- Held until the transaction ends. Invoker's rights: they read nothing. A change locks, an issue
-- shares. PostgreSQL queues a new share behind a waiting change, so a change is not starved.
CREATE FUNCTION "pm_numbering_key"("p_project" uuid, "p_series" text) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT hashtextextended(
		'pm.numbering:' || coalesce(current_setting('app.tenant_id', true), '') || ':' || p_project::text || ':' || p_series, 0)
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_numbering_lock"("p_project" uuid, "p_series" text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
	SELECT pg_advisory_xact_lock(public.pm_numbering_key(p_project, p_series))
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_numbering_share_lock"("p_project" uuid, "p_series" text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public, pg_temp AS $$
	SELECT pg_advisory_xact_lock_shared(public.pm_numbering_key(p_project, p_series))
$$;
--> statement-breakpoint
-- Both sides of the race. After waiting for the lock, a read must see the other side's commit,
-- which only READ COMMITTED gives.
CREATE FUNCTION "pm_numbering_issue_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'record numbers are issued only under READ COMMITTED';
	END IF;
	PERFORM public.pm_numbering_share_lock(NEW.project_id, NEW.series);
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_numbering_scheme_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
	latest record;
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'number patterns are changed only under READ COMMITTED';
	END IF;
	PERFORM public.pm_numbering_lock(NEW.project_id, NEW.series);
	SELECT s.version, s.sequence_scope INTO latest FROM public.record_numbering_scheme s
		WHERE s.tenant_id = NEW.tenant_id AND s.project_id = NEW.project_id AND s.series = NEW.series
		ORDER BY s.version DESC LIMIT 1;
	IF NEW.version <> coalesce(latest.version, 0) + 1 THEN
		RAISE EXCEPTION 'number pattern versions follow one another'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'record_numbering_scheme_version_order';
	END IF;
	-- Without a stored version the numbers so far used the default scope.
	IF NEW.sequence_scope <> coalesce(latest.sequence_scope, 'project_type') AND EXISTS (
		SELECT 1 FROM public.record_number_counter c
		WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id AND c.series = NEW.series) THEN
		RAISE EXCEPTION 'a number of this series has been issued, so its sequence scope stays'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'record_numbering_scheme_frozen';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_numbering_counter_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.next_value < OLD.next_value THEN
		RAISE EXCEPTION 'a record number counter never goes back'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'record_number_counter_forward_only';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "record_number_counter_issue_guard" BEFORE INSERT ON "record_number_counter"
FOR EACH ROW EXECUTE FUNCTION "pm_numbering_issue_guard"();
--> statement-breakpoint
CREATE TRIGGER "record_number_counter_forward_only" BEFORE UPDATE ON "record_number_counter"
FOR EACH ROW EXECUTE FUNCTION "pm_numbering_counter_guard"();
--> statement-breakpoint
CREATE TRIGGER "record_numbering_scheme_guard" BEFORE INSERT ON "record_numbering_scheme"
FOR EACH ROW EXECUTE FUNCTION "pm_numbering_scheme_guard"();
