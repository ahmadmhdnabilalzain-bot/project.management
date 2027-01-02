-- M07-9a (ITP-2): a work inspection names a plan point, and a hold point is released once, by a
-- signed decision (design 04-itp §4 and §5).
-- Restore: before any request names a point, drop hold_point_releases, the point column and its
-- check, set no_itp_reason NOT NULL again with its old check, restore itp_guard from the ITP-1
-- migration and drop hold_point_release_guard; after one, restore the pre-migration backup.
ALTER TABLE "inspection_requests" ADD COLUMN "itp_point_id" uuid;--> statement-breakpoint
ALTER TABLE "inspection_requests" ALTER COLUMN "no_itp_reason" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_requests" DROP CONSTRAINT "inspection_requests_reason_present";--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_point_or_reason" CHECK (("inspection_requests"."itp_point_id" is null) = (coalesce(length(btrim("inspection_requests"."no_itp_reason")), 0) > 0));--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_point_fk" FOREIGN KEY ("tenant_id","project_id","itp_point_id") REFERENCES "public"."itp_points"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_requests_point_idx" ON "inspection_requests" USING btree ("tenant_id","project_id","itp_point_id");--> statement-breakpoint
CREATE TABLE "hold_point_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"itp_point_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"released_by" uuid NOT NULL,
	"released_at" timestamp with time zone NOT NULL,
	"signature_event_id" uuid NOT NULL,
	CONSTRAINT "hold_point_releases_point_uq" UNIQUE("tenant_id","project_id","itp_point_id")
);
--> statement-breakpoint
ALTER TABLE "hold_point_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hold_point_releases" ADD CONSTRAINT "hold_point_releases_request_fk" FOREIGN KEY ("tenant_id","project_id","request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_point_releases" ADD CONSTRAINT "hold_point_releases_attempt_fk" FOREIGN KEY ("tenant_id","project_id","attempt_id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_point_releases" ADD CONSTRAINT "hold_point_releases_point_fk" FOREIGN KEY ("tenant_id","project_id","itp_point_id") REFERENCES "public"."itp_points"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_point_releases" ADD CONSTRAINT "hold_point_releases_releaser_fk" FOREIGN KEY ("tenant_id","released_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hold_point_releases_request_idx" ON "hold_point_releases" USING btree ("tenant_id","project_id","request_id");--> statement-breakpoint
CREATE INDEX "hold_point_releases_attempt_idx" ON "hold_point_releases" USING btree ("tenant_id","project_id","attempt_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "hold_point_releases" AS PERMISSIVE FOR ALL TO "pm_app" USING ("hold_point_releases"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid and "hold_point_releases"."project_id" = NULLIF(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("hold_point_releases"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid and "hold_point_releases"."project_id" = NULLIF(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "hold_point_releases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Who asked for the inspection never releases it, and the point released is the one it inspects.
CREATE FUNCTION "hold_point_release_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.inspection_requests r
		JOIN public.inspection_attempts a ON a.tenant_id = r.tenant_id AND a.request_id = r.id
		JOIN public.itp_points p ON p.tenant_id = r.tenant_id AND p.id = r.itp_point_id
		JOIN public.itp i ON i.tenant_id = p.tenant_id AND i.id = p.itp_id
		JOIN public.wbs_nodes planned ON planned.tenant_id = i.tenant_id AND planned.id = i.wbs_node_id
		JOIN public.wbs_nodes done ON done.tenant_id = r.tenant_id AND done.id = r.wbs_node_id
		WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id AND a.id = NEW.attempt_id
			AND r.itp_point_id = NEW.itp_point_id AND p.point_type = 'hold'
			AND a.result IN ('approved', 'approved_with_comments')
			AND NEW.wbs_node_id = r.wbs_node_id
			AND (done.path = planned.path OR starts_with(done.path, planned.path || '/'))
			AND NEW.released_by <> r.created_by AND NEW.released_by IS DISTINCT FROM a.submitted_by
	) THEN
		RAISE EXCEPTION 'this release does not follow from an approved inspection by another person'
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "hold_point_releases_guard" BEFORE INSERT ON "hold_point_releases"
	FOR EACH ROW EXECUTE FUNCTION "hold_point_release_guard"();
--> statement-breakpoint
-- Written once: no update, no delete.
GRANT SELECT, INSERT ON "hold_point_releases" TO "pm_app";
--> statement-breakpoint
-- A plan now closes once every hold point of it is released.
CREATE OR REPLACE FUNCTION "itp_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF OLD.status = 'closed' THEN
		RAISE EXCEPTION 'a closed plan cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN
		(('draft', 'submitted'), ('submitted', 'draft'), ('submitted', 'approved'),
		 ('approved', 'active'), ('active', 'closed')) THEN
		RAISE EXCEPTION 'a plan does not go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status <> 'draft' AND (NEW.title, NEW.discipline_code, NEW.wbs_node_id, NEW.spec_clause, NEW.lang)
		IS DISTINCT FROM (OLD.title, OLD.discipline_code, OLD.wbs_node_id, OLD.spec_clause, OLD.lang) THEN
		RAISE EXCEPTION 'a plan that was sent cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status = 'draft' AND NEW.status = 'submitted' AND (
		NOT EXISTS (SELECT 1 FROM public.itp_points p WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id)
		OR EXISTS (SELECT 1 FROM public.itp_points p
			WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id AND length(btrim(coalesce(p.criteria, ''))) = 0)
	) THEN
		RAISE EXCEPTION 'a plan is sent with points, each with criteria' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.status = 'closed' AND EXISTS (SELECT 1 FROM public.itp_points p
		WHERE p.tenant_id = NEW.tenant_id AND p.itp_id = NEW.id AND p.point_type = 'hold'
		AND NOT EXISTS (SELECT 1 FROM public.hold_point_releases h
			WHERE h.tenant_id = p.tenant_id AND h.itp_point_id = p.id)) THEN
		RAISE EXCEPTION 'a plan with an unreleased hold point stays open' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
GRANT UPDATE ("itp_point_id") ON "inspection_requests" TO "pm_app";
