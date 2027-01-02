-- Contract revisions of drawings (design 02 §2.3, fault F-11): an IFC drawing is in the contract
-- phase, and a design drawing turns into one by being issued for construction, once.
ALTER TABLE "drawings" ADD COLUMN "construction_issued_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "construction_issued_by" uuid;
--> statement-breakpoint
-- Whether the current published revision is a contract one (C). Kept on the drawing row, which a
-- company reads also when it holds no grant on that revision. No revision is one before this.
ALTER TABLE "drawings" ADD COLUMN "current_is_contract" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Existing IFC drawings. Their codes stay; the next revision is C01. FORCE row security would hide
-- every row from this role.
ALTER TABLE "drawings" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE "drawings" SET "revision_phase" = 'contract' WHERE "drawing_type" = 'ifc';
--> statement-breakpoint
ALTER TABLE "drawings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_contract_is_ifc" CHECK (("drawings"."drawing_type" = 'ifc') = ("drawings"."revision_phase" = 'contract'));
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_construction_issue_complete" CHECK (("drawings"."construction_issued_at" is null) = ("drawings"."construction_issued_by" is null) and ("drawings"."construction_issued_at" is null or "drawings"."drawing_type" = 'ifc'));
--> statement-breakpoint
-- As in 0052_m02_2a, with the phase rules added (DC007).
CREATE OR REPLACE FUNCTION "public"."drawings_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF NEW.ref IS DISTINCT FROM OLD.ref THEN
			RAISE EXCEPTION 'the number of a drawing never changes' USING ERRCODE = 'DC002';
		END IF;
		IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id THEN
			RAISE EXCEPTION 'the originator of a drawing never changes' USING ERRCODE = 'DC006';
		END IF;
		-- A design drawing turns into an IFC one; no other type changes, and there is no way back.
		IF (NEW.drawing_type IS DISTINCT FROM OLD.drawing_type
				AND (NEW.drawing_type <> 'ifc' OR OLD.drawing_type NOT IN ('concept', 'schematic', 'detailed_design')))
			OR (OLD.revision_phase = 'contract' AND NEW.revision_phase <> 'contract')
			OR (OLD.construction_issued_at IS NOT NULL
				AND ROW(NEW.construction_issued_at, NEW.construction_issued_by)
					IS DISTINCT FROM ROW(OLD.construction_issued_at, OLD.construction_issued_by)) THEN
			RAISE EXCEPTION 'a drawing issued for construction stays so' USING ERRCODE = 'DC007';
		END IF;
		-- Follows the pointer, and nothing else writes it. The originator, who alone moves the
		-- pointer, holds every revision of the drawing.
		IF NEW.current_published_revision_id IS DISTINCT FROM OLD.current_published_revision_id THEN
			NEW.current_is_contract := EXISTS (
				SELECT 1 FROM public.drawing_revisions r
				WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.current_published_revision_id
					AND r.code LIKE 'C%'
			);
		ELSE
			NEW.current_is_contract := OLD.current_is_contract;
		END IF;
	ELSE
		IF NOT EXISTS (
			SELECT 1 FROM public.record_number_issue i
			WHERE i.tenant_id = NEW.tenant_id AND i.project_id = NEW.project_id
				AND i.series = 'DWG' AND i.number = NEW.ref
		) THEN
			RAISE EXCEPTION 'the number of a drawing must be issued by NumberingService' USING ERRCODE = 'DC001';
		END IF;
		IF NEW.drawing_type = 'ifc' THEN
			NEW.revision_phase := 'contract';
		END IF;
		NEW.current_is_contract := false;
	END IF;
	RETURN NEW;
END $$;
