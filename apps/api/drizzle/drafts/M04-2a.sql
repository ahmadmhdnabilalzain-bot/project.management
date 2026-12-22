-- M04-2a: progress tables, append-only entries and verifications (design live-progress-report.md
-- sections 8.1 and 8.2). Class WSH (project scope), except the tenant-wide marker progress_node_used.
-- No column holds money.
-- Prerequisites: role pm_app (infra/docker/postgres/init/01-roles.sql).
-- Rollback/restore: restore the pre-migration backup; entries and verifications are audit evidence.
-- Before any entry exists, dropping the tables, the two triggers on wbs_nodes and the functions
-- named progress_* also works.

CREATE TABLE "progress_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"entry_seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "progress_entry_entry_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"as_of_date" date NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_by" uuid NOT NULL,
	"claimed_by_org_id" uuid NOT NULL,
	"claimed_ppm" integer NOT NULL,
	"quantity_milli" bigint,
	"steps_done" integer[],
	"manual_bp" integer,
	"source_dsr_line_id" uuid,
	"is_correction" boolean DEFAULT false NOT NULL,
	"correction_reason" text,
	CONSTRAINT "progress_entry_scope_uq" UNIQUE("tenant_id","project_id","wbs_node_id","id"),
	CONSTRAINT "progress_entry_ppm" CHECK ("progress_entry"."claimed_ppm" between 0 and 1000000),
	CONSTRAINT "progress_entry_quantity" CHECK ("progress_entry"."quantity_milli" >= 0),
	CONSTRAINT "progress_entry_manual" CHECK ("progress_entry"."manual_bp" between 0 and 10000),
	CONSTRAINT "progress_entry_correction" CHECK ("progress_entry"."is_correction" = false or length(btrim("progress_entry"."correction_reason")) > 0),
	CONSTRAINT "progress_entry_reason_length" CHECK (char_length("progress_entry"."correction_reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "progress_entry" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_entry" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_leaf_current" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"claimed_entry_id" uuid NOT NULL,
	"claimed_ppm" integer NOT NULL,
	"claimed_as_of" date NOT NULL,
	"certified_verification_id" uuid,
	"certified_ppm" integer,
	"certified_as_of" date,
	"certified_entry_seq" bigint,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "progress_leaf_current_pk" PRIMARY KEY("tenant_id","wbs_node_id"),
	CONSTRAINT "progress_leaf_current_certified" CHECK (num_nulls("progress_leaf_current"."certified_verification_id", "progress_leaf_current"."certified_ppm", "progress_leaf_current"."certified_as_of", "progress_leaf_current"."certified_entry_seq") in (0, 4))
);
--> statement-breakpoint
ALTER TABLE "progress_leaf_current" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_leaf_current" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_method_step" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"weight_bp" integer NOT NULL,
	CONSTRAINT "progress_method_step_pk" PRIMARY KEY("tenant_id","wbs_node_id","ordinal"),
	CONSTRAINT "progress_method_step_ordinal" CHECK ("progress_method_step"."ordinal" >= 1),
	CONSTRAINT "progress_method_step_weight" CHECK ("progress_method_step"."weight_bp" between 1 and 10000)
);
--> statement-breakpoint
ALTER TABLE "progress_method_step" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_method_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_node_used" (
	"tenant_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	CONSTRAINT "progress_node_used_pk" PRIMARY KEY("tenant_id","wbs_node_id")
);
--> statement-breakpoint
ALTER TABLE "progress_node_used" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_node_used" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_verification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"report_id" uuid,
	"status" text NOT NULL,
	"verified_ppm" integer,
	"verified_quantity_milli" bigint,
	"comment" text,
	"verified_by" uuid NOT NULL,
	"verified_by_org_id" uuid NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "progress_verification_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "progress_verification_status" CHECK ("progress_verification"."status" in ('accepted', 'adjusted', 'rejected')),
	CONSTRAINT "progress_verification_value" CHECK (("progress_verification"."status" = 'rejected') = ("progress_verification"."verified_ppm" is null)),
	CONSTRAINT "progress_verification_ppm" CHECK ("progress_verification"."verified_ppm" between 0 and 1000000),
	CONSTRAINT "progress_verification_quantity" CHECK ("progress_verification"."verified_quantity_milli" >= 0),
	CONSTRAINT "progress_verification_comment" CHECK ("progress_verification"."status" = 'accepted' or coalesce(length(btrim("progress_verification"."comment")), 0) > 0),
	CONSTRAINT "progress_verification_comment_length" CHECK (char_length("progress_verification"."comment") <= 500)
);
--> statement-breakpoint
ALTER TABLE "progress_verification" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_verification" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_weight" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"weight_set_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"parent_node_id" uuid,
	"weight_bp" integer NOT NULL,
	"nano" bigint,
	CONSTRAINT "progress_weight_pk" PRIMARY KEY("tenant_id","weight_set_id","wbs_node_id"),
	CONSTRAINT "progress_weight_bp" CHECK ("progress_weight"."weight_bp" between 1 and 10000),
	CONSTRAINT "progress_weight_nano" CHECK ("progress_weight"."nano" >= 0)
);
--> statement-breakpoint
ALTER TABLE "progress_weight" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_weight" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "progress_weight_set" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"basis" text NOT NULL,
	"source_import_id" uuid,
	"tree_sha256" text,
	"activated_by" uuid,
	"activated_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "progress_weight_set_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "progress_weight_set_version_uq" UNIQUE("tenant_id","project_id","version_no"),
	CONSTRAINT "progress_weight_set_status" CHECK ("progress_weight_set"."status" in ('draft', 'active', 'superseded')),
	CONSTRAINT "progress_weight_set_basis" CHECK ("progress_weight_set"."basis" in ('equal', 'manual', 'effort', 'manual_declared')),
	CONSTRAINT "progress_weight_set_tree_hash" CHECK ("progress_weight_set"."tree_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "progress_weight_set" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_weight_set" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "wbs_progress_config" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"progress_method" text NOT NULL,
	"uom" text,
	"total_quantity_milli" bigint,
	"is_inspected" boolean DEFAULT false NOT NULL,
	"is_sequential" boolean DEFAULT false NOT NULL,
	"planned_start" date,
	"planned_finish" date,
	"lbs_node_id" uuid,
	"discipline" text,
	"responsible_org_id" uuid,
	"actual_start" date,
	"total_float_days" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "wbs_progress_config_pk" PRIMARY KEY("tenant_id","wbs_node_id"),
	CONSTRAINT "wbs_progress_config_method" CHECK ("wbs_progress_config"."progress_method" in ('quantity_measured', 'units_complete', 'milestone_steps', 'manual_percent')),
	CONSTRAINT "wbs_progress_config_dates" CHECK ("wbs_progress_config"."planned_finish" >= "wbs_progress_config"."planned_start"),
	CONSTRAINT "wbs_progress_config_quantity" CHECK ("wbs_progress_config"."progress_method" not in ('quantity_measured', 'units_complete') or "wbs_progress_config"."total_quantity_milli" > 0),
	CONSTRAINT "wbs_progress_config_uom" CHECK ("wbs_progress_config"."uom" ~ '^[A-Za-z0-9/%.]{1,16}$'),
	CONSTRAINT "wbs_progress_config_discipline" CHECK ("wbs_progress_config"."discipline" ~ '^[a-z0-9_]{1,32}$')
);
--> statement-breakpoint
ALTER TABLE "wbs_progress_config" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "wbs_progress_config" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_entry" ADD CONSTRAINT "progress_entry_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_leaf_current" ADD CONSTRAINT "progress_leaf_current_entry_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id","claimed_entry_id") REFERENCES "public"."progress_entry"("tenant_id","project_id","wbs_node_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_leaf_current" ADD CONSTRAINT "progress_leaf_current_verification_fk" FOREIGN KEY ("tenant_id","project_id","certified_verification_id") REFERENCES "public"."progress_verification"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_method_step" ADD CONSTRAINT "progress_method_step_config_fk" FOREIGN KEY ("tenant_id","wbs_node_id") REFERENCES "public"."wbs_progress_config"("tenant_id","wbs_node_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_verification" ADD CONSTRAINT "progress_verification_entry_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id","entry_id") REFERENCES "public"."progress_entry"("tenant_id","project_id","wbs_node_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_weight" ADD CONSTRAINT "progress_weight_set_fk" FOREIGN KEY ("tenant_id","project_id","weight_set_id") REFERENCES "public"."progress_weight_set"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_weight" ADD CONSTRAINT "progress_weight_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "wbs_progress_config" ADD CONSTRAINT "wbs_progress_config_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "progress_entry_effective_idx" ON "progress_entry" USING btree ("tenant_id","project_id","wbs_node_id","as_of_date" DESC NULLS LAST,"entry_seq" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "progress_entry_seq_idx" ON "progress_entry" USING btree ("tenant_id","project_id","entry_seq");
--> statement-breakpoint
CREATE INDEX "progress_leaf_current_project_idx" ON "progress_leaf_current" USING btree ("tenant_id","project_id");
--> statement-breakpoint
CREATE INDEX "progress_verification_node_idx" ON "progress_verification" USING btree ("tenant_id","project_id","wbs_node_id","verified_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "progress_weight_parent_idx" ON "progress_weight" USING btree ("tenant_id","weight_set_id","parent_node_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "progress_weight_set_one_active_uq" ON "progress_weight_set" USING btree ("tenant_id","project_id") WHERE "progress_weight_set"."status" = 'active';
--> statement-breakpoint
CREATE INDEX "wbs_progress_config_org_idx" ON "wbs_progress_config" USING btree ("tenant_id","project_id","responsible_org_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_entry" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_entry"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_entry"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_entry"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_entry"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_leaf_current" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_leaf_current"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_leaf_current"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_leaf_current"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_leaf_current"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_method_step" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_method_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_method_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_method_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_method_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "progress_node_used" AS PERMISSIVE FOR ALL TO public USING ("progress_node_used"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("progress_node_used"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_verification" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_verification"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_verification"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_verification"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_verification"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_weight" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_weight"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_weight"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_weight"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_weight"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_weight_set" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_weight_set"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_weight_set"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_weight_set"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_weight_set"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "wbs_progress_config" AS PERMISSIVE FOR ALL TO "pm_app" USING ("wbs_progress_config"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wbs_progress_config"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("wbs_progress_config"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wbs_progress_config"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- pm_app: the entry and verification commands only. Configuration, steps and weights have no
-- writer yet (the baseline import and weight-set slices add their grants).
GRANT SELECT ON "wbs_progress_config", "progress_method_step", "progress_weight_set", "progress_weight" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("actual_start", "row_version") ON "wbs_progress_config" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "progress_entry", "progress_verification", "progress_node_used" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "progress_leaf_current" TO "pm_app";
--> statement-breakpoint
-- Append-only: not even the table owner changes or removes a claim or a decision.
CREATE FUNCTION "progress_refuse_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
		USING ERRCODE = 'restrict_violation', CONSTRAINT = 'progress_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "progress_entry_append_only" BEFORE UPDATE OR DELETE ON "progress_entry" FOR EACH ROW EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "progress_entry_no_truncate" BEFORE TRUNCATE ON "progress_entry" FOR EACH STATEMENT EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "progress_verification_append_only" BEFORE UPDATE OR DELETE ON "progress_verification" FOR EACH ROW EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "progress_verification_no_truncate" BEFORE TRUNCATE ON "progress_verification" FOR EACH STATEMENT EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
-- A claim is made on a live leaf. The node is locked so a child cannot be added at the same time
-- (the trigger on wbs_nodes takes the conflicting share lock).
CREATE FUNCTION "progress_entry_check_leaf"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM 1 FROM public.wbs_nodes n
		WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.wbs_node_id AND n.deleted_at IS NULL
		FOR UPDATE;
	IF NOT FOUND OR EXISTS (
		SELECT 1 FROM public.wbs_nodes c
		WHERE c.tenant_id = NEW.tenant_id AND c.parent_id = NEW.wbs_node_id AND c.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'node % is not a live leaf', NEW.wbs_node_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_entry_leaf';
	END IF;
	INSERT INTO public.progress_node_used (tenant_id, wbs_node_id)
		VALUES (NEW.tenant_id, NEW.wbs_node_id) ON CONFLICT DO NOTHING;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "progress_entry_leaf_only" BEFORE INSERT ON "progress_entry" FOR EACH ROW EXECUTE FUNCTION "progress_entry_check_leaf"();
--> statement-breakpoint
-- A node with entries cannot become a parent. It reads the tenant-wide marker, not the
-- project-scoped entries, so it also holds for writers that bind no project.
CREATE FUNCTION "progress_refuse_child_of_used_node"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.parent_id IS NULL THEN
		RETURN NEW;
	END IF;
	PERFORM 1 FROM public.wbs_nodes p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.parent_id FOR SHARE;
	IF EXISTS (
		SELECT 1 FROM public.progress_node_used u
		WHERE u.tenant_id = NEW.tenant_id AND u.wbs_node_id = NEW.parent_id
	) THEN
		RAISE EXCEPTION 'node % has progress entries and cannot have children', NEW.parent_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_node_has_entries';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "wbs_nodes_progress_child_insert" BEFORE INSERT ON "wbs_nodes" FOR EACH ROW EXECUTE FUNCTION "progress_refuse_child_of_used_node"();
--> statement-breakpoint
CREATE TRIGGER "wbs_nodes_progress_child_move" BEFORE UPDATE OF "parent_id" ON "wbs_nodes" FOR EACH ROW WHEN (NEW.parent_id IS DISTINCT FROM OLD.parent_id) EXECUTE FUNCTION "progress_refuse_child_of_used_node"();
--> statement-breakpoint
-- Who enters may not verify: the maker is read from the entry, not from the caller.
CREATE FUNCTION "progress_verification_not_maker"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.progress_entry e
		WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.entry_id AND e.claimed_by = NEW.verified_by
	) THEN
		RAISE EXCEPTION 'the author of entry % may not verify it', NEW.entry_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_verification_not_maker';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "progress_verification_maker_checker" BEFORE INSERT ON "progress_verification" FOR EACH ROW EXECUTE FUNCTION "progress_verification_not_maker"();
--> statement-breakpoint
-- The steps of one node weigh 10,000 in total, checked when the transaction commits.
CREATE FUNCTION "progress_steps_sum"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	total bigint;
	node uuid;
	tenant uuid;
BEGIN
	IF TG_OP = 'DELETE' THEN
		node := OLD.wbs_node_id;
		tenant := OLD.tenant_id;
	ELSE
		node := NEW.wbs_node_id;
		tenant := NEW.tenant_id;
	END IF;
	SELECT sum(s.weight_bp) INTO total FROM public.progress_method_step s
		WHERE s.tenant_id = tenant AND s.wbs_node_id = node;
	IF total IS NOT NULL AND total <> 10000 THEN
		RAISE EXCEPTION 'step weights of node % sum to %, not 10000', node, total
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_method_step_sum';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "progress_method_step_sum_check" AFTER INSERT OR UPDATE OR DELETE ON "progress_method_step" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "progress_steps_sum"();
--> statement-breakpoint
-- A weight set is edited only while it is a draft. The one later change is active -> superseded.
CREATE FUNCTION "progress_weight_set_frozen"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.status = 'draft' THEN
		IF TG_OP = 'DELETE' THEN
			RETURN OLD;
		END IF;
		RETURN NEW;
	END IF;
	IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status = 'superseded'
		AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'weight set % is % and cannot be changed', OLD.id, OLD.status
		USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_weight_set_frozen';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "progress_weight_set_edit" BEFORE UPDATE OR DELETE ON "progress_weight_set" FOR EACH ROW EXECUTE FUNCTION "progress_weight_set_frozen"();
--> statement-breakpoint
CREATE FUNCTION "progress_weight_frozen"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	set_id uuid;
	tenant uuid;
BEGIN
	IF TG_OP = 'INSERT' THEN
		set_id := NEW.weight_set_id;
		tenant := NEW.tenant_id;
	ELSE
		set_id := OLD.weight_set_id;
		tenant := OLD.tenant_id;
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.progress_weight_set w
		WHERE w.tenant_id = tenant AND w.id = set_id AND w.status <> 'draft'
	) THEN
		RAISE EXCEPTION 'weights of set % are frozen: the set is not a draft', set_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_weight_set_frozen';
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "progress_weight_edit" BEFORE INSERT OR UPDATE OR DELETE ON "progress_weight" FOR EACH ROW EXECUTE FUNCTION "progress_weight_frozen"();
