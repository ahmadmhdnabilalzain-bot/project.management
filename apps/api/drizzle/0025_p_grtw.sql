-- Write checks on the GRT class: a party that only reads cannot write (spec 01 section 5.5).
--
-- pm_app may write a GRT row only when its organisation takes part in the project as `active` with a
-- login, or the transaction is marked as a system job (`markSystemWriter`). The policies are TO
-- pm_app, so the definer roles are not affected. Stacked on P-GRT, which restricts reading.
--
-- Rollback: drop the three grt_writer_* policies on every GRT table, then
-- DROP FUNCTION public.grt_caller_may_write().

CREATE FUNCTION "public"."grt_caller_may_write"() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT coalesce(nullif(current_setting('app.system_writer', true), '') = 'workflow_timer', false)
		OR EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid
				AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
		)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."grt_caller_may_write"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."grt_caller_may_write"() TO "pm_app";--> statement-breakpoint
-- Each changed table is altered so that the schema snapshot check knows this draft changes it.
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_workflow_instance" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_workflow_instance" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_workflow_instance" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_workflow_step" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_workflow_step" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_workflow_step" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_workflow_decision" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_workflow_decision" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_workflow_decision" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_workflow_timer" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_workflow_timer" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_workflow_timer" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
