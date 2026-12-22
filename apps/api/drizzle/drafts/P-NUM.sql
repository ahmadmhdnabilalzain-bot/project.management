-- P-NUM (spec 02 section 4.2): a number pattern per project and record series, and one counter per
-- sequence scope of a series. A series is frozen by its first issued number: the database takes one
-- lock per (tenant, project, series) on both paths, so a pattern change and a first issue cannot
-- both commit.
-- Rollback/restore: before any scoped counter exists, drop the triggers, functions, the new table
-- and `scope_key`, and restore the three-column primary key. After numbers have been issued from a
-- scoped counter, restore the pre-migration backup instead.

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
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_numbering_scheme_series_uq" UNIQUE("tenant_id","project_id","series"),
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
GRANT UPDATE ("pattern", "sequence_scope", "row_version", "updated_by", "updated_at") ON "record_numbering_scheme" TO "pm_app";
--> statement-breakpoint
-- Held until the transaction ends. Invoker's rights: it reads nothing.
CREATE FUNCTION "pm_numbering_lock"("p_project" uuid, "p_series" text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
	SELECT pg_advisory_xact_lock(hashtextextended(
		'pm.numbering:' || coalesce(current_setting('app.tenant_id', true), '') || ':' || p_project::text || ':' || p_series, 0))
$$;
--> statement-breakpoint
-- Both sides of the freeze. After waiting for the lock, a read must see the other side's commit,
-- which only READ COMMITTED gives.
CREATE FUNCTION "pm_numbering_issue_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'record numbers are issued only under READ COMMITTED';
	END IF;
	PERFORM public.pm_numbering_lock(NEW.project_id, NEW.series);
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_numbering_scheme_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'number patterns are changed only under READ COMMITTED';
	END IF;
	PERFORM public.pm_numbering_lock(NEW.project_id, NEW.series);
	IF EXISTS (SELECT 1 FROM public.record_number_counter c
		WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.project_id AND c.series = NEW.series) THEN
		RAISE EXCEPTION 'a number of this series has been issued'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'record_numbering_scheme_frozen';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "record_number_counter_issue_guard" BEFORE INSERT ON "record_number_counter"
FOR EACH ROW EXECUTE FUNCTION "pm_numbering_issue_guard"();
--> statement-breakpoint
CREATE TRIGGER "record_numbering_scheme_frozen" BEFORE INSERT OR UPDATE ON "record_numbering_scheme"
FOR EACH ROW EXECUTE FUNCTION "pm_numbering_scheme_guard"();
