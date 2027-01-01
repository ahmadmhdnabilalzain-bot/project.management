-- P-PERSONRULES (M11-2a, follow-up): every worker has a person record, and a person has one current
-- document of a type unless several are normal. It follows P-PERSONDOC and needs its tables.
--
-- The record is made by the database with the worker, on every path (the roster's routes, the staff
-- documents routes, the demo seed), so nobody is entered twice. Job, emirate profile and residency
-- regime are not known then and are not guessed: they stay null until the holder enters them, and
-- a person without them is not assessed (design 2.5).
--
-- "Current" is a submitted document. Certificates and training records (domains competency and
-- training) may be several; of every other type there is one, replaced by its renewal.
--
-- Data: one person_record for each worker that is already there. Rollback: drop the two triggers and
-- their functions, delete the records that hold nulls and no document, and set the columns NOT NULL.

ALTER TABLE "person_record" ALTER COLUMN "staff_role_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "person_record" ALTER COLUMN "emirate_profile" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "person_record" ALTER COLUMN "residency_regime" DROP NOT NULL;--> statement-breakpoint
-- Existing workers. FORCE row security would hide every row from this role.
ALTER TABLE "worker" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_record" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "person_record" ("tenant_id", "owner_org_id", "employer_org_id", "subject_kind", "worker_id", "is_synthetic", "created_by", "updated_by")
SELECT w.tenant_id, w.owner_org_id, w.employer_org_id, 'worker', w.id, w.is_synthetic, w.created_by, w.created_by
FROM "worker" w
WHERE NOT EXISTS (
	SELECT 1 FROM "person_record" p
	WHERE p.tenant_id = w.tenant_id AND p.owner_org_id = w.owner_org_id AND p.worker_id = w.id
);--> statement-breakpoint
ALTER TABLE "person_record" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Runs with the writer's rights and is not a definer: whoever may add a worker for a holder may add
-- that holder's record of them, and no other.
CREATE FUNCTION "public"."worker_person_record"() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	INSERT INTO public.person_record (tenant_id, owner_org_id, employer_org_id, subject_kind, worker_id, is_synthetic, created_by, updated_by)
	VALUES (NEW.tenant_id, NEW.owner_org_id, NEW.employer_org_id, 'worker', NEW.id, NEW.is_synthetic, NEW.created_by, NEW.created_by);
	RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."worker_person_record"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "worker_person_record" AFTER INSERT ON "worker"
FOR EACH ROW EXECUTE FUNCTION "public"."worker_person_record"();--> statement-breakpoint
-- Named to run before person_document_rules, which takes a share lock on the same person: taking
-- the stronger lock first cannot end in two writers each waiting for the other.
CREATE FUNCTION "public"."person_document_one_current"() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.document_type t
		WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.document_type_id
			AND t.domain IN ('competency', 'training')
	) THEN
		RETURN NEW;
	END IF;
	-- One submit at a time for a person, so the next one sees what this one made current.
	PERFORM 1 FROM public.person_record p
	WHERE p.tenant_id = NEW.tenant_id AND p.owner_org_id = NEW.owner_org_id AND p.id = NEW.person_id
	FOR NO KEY UPDATE;
	IF EXISTS (
		SELECT 1 FROM public.person_document other
		WHERE other.tenant_id = NEW.tenant_id AND other.owner_org_id = NEW.owner_org_id
			AND other.person_id = NEW.person_id AND other.document_type_id = NEW.document_type_id
			AND other.state = 'submitted' AND other.id <> NEW.id
			AND other.id IS DISTINCT FROM NEW.supersedes_id
	) THEN
		RAISE EXCEPTION 'this person has a current document of this type: renew that one'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'person_document_one_current';
	END IF;
	RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."person_document_one_current"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "person_document_one_current" BEFORE UPDATE OF "state" ON "person_document"
FOR EACH ROW WHEN (OLD.state = 'draft' AND NEW.state = 'submitted')
EXECUTE FUNCTION "public"."person_document_one_current"();
