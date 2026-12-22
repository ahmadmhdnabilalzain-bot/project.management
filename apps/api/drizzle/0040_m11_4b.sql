-- M11-4b, the deployed headcount (docs/design/named-people-privacy.md sections 4 and 5): a party that
-- may not read a name still learns how many people each company has on the project, by trade.
--
-- roster_deployed_headcount() runs as pm_roster_definer, reads the assignments of the transaction's
-- tenant and project across holders, and returns company ids, trade codes and numbers. The
-- small-count threshold of five is applied here, so a raw call shows no more than the route does.
-- It takes no argument: the scope comes from the request settings and the day is today's.
-- Needs the role pm_roster_definer (database init scripts) and the tables of M11-4a, which must be
-- numbered first.
--
-- Rollback: DROP FUNCTION "roster_deployed_headcount"(); DROP POLICY "roster_definer_read" ON
-- "project_person" and ON "worker"; REVOKE ALL ON "project_person", "worker", "trade",
-- "participants" FROM "pm_roster_definer". No data is changed.
CREATE POLICY "roster_definer_read" ON "project_person" AS PERMISSIVE FOR SELECT TO "pm_roster_definer" USING ("project_person"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_person"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "roster_definer_read" ON "worker" AS PERMISSIVE FOR SELECT TO "pm_roster_definer" USING ("worker"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id", "employer_org_id", "worker_id", "trade_id", "status", "from_date", "to_date") ON "project_person" TO "pm_roster_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "status") ON "worker" TO "pm_roster_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "code") ON "trade" TO "pm_roster_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "organisation_id", "status", "deleted_at") ON "participants" TO "pm_roster_definer";--> statement-breakpoint
-- row_kind: 'trade' is a published company cell (trade_code NULL is "other trades"), 'others' the
-- companies under the threshold together, and 'incomplete' says people were left out, with no number.
CREATE FUNCTION "public"."roster_deployed_headcount"()
RETURNS TABLE ("row_kind" text, "organisation_id" uuid, "trade_code" text, "deployed" integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	WITH "deployed" AS (
		SELECT a.employer_org_id AS org, a.owner_org_id AS holder, t.code AS trade, a.worker_id
		FROM public.project_person a
		JOIN public.worker w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id AND w.status = 'active'
		JOIN public.trade t ON t.tenant_id = a.tenant_id AND t.id = a.trade_id
		WHERE a.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
			AND a.project_id = nullif(current_setting('app.project_id', true), '')::uuid
			AND a.status = 'active'
			AND a.from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date
			AND (a.to_date IS NULL OR a.to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date)
			AND EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = a.tenant_id AND p.project_id = a.project_id
					AND p.organisation_id = a.employer_org_id
					AND p.status <> 'removed' AND p.deleted_at IS NULL
			)
	), "cells" AS (
		SELECT org, trade, count(DISTINCT worker_id)::integer AS n FROM "deployed" GROUP BY org, trade
	), "companies" AS (
		SELECT org, sum(n)::integer AS total, coalesce(sum(n) FILTER (WHERE n < 5), 0) AS small
		FROM "cells" GROUP BY org
	), "ranked" AS (
		-- Smallest first: "before" is what the trades ahead of this one hold.
		SELECT c.org, c.trade, c.n, co.small,
			coalesce(sum(c.n) OVER (
				PARTITION BY c.org ORDER BY c.n, c.trade ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
			), 0) AS before
		FROM "cells" c JOIN "companies" co USING (org)
		WHERE co.total >= 5
	), "published" AS (
		-- A trade under five is pooled; the pool then takes the next smallest until it holds five.
		SELECT org, CASE WHEN n < 5 OR (small > 0 AND before < 5) THEN NULL ELSE trade END AS trade, n
		FROM "ranked"
	), "holders" AS (
		-- What each holding organisation put into the pool: it knows that part already.
		SELECT count(DISTINCT d.worker_id)::integer AS n
		FROM "deployed" d JOIN "companies" co USING (org)
		WHERE co.total < 5
		GROUP BY d.holder
	), "pool" AS (
		-- "rest" is what the largest holder cannot account for by itself.
		SELECT sum(n)::integer AS total, sum(n) - max(n) AS rest FROM "holders"
	)
	SELECT 'trade', org, trade, sum(n)::integer FROM "published" GROUP BY org, trade
	UNION ALL
	SELECT 'others', NULL, NULL, total FROM "pool" WHERE rest >= 5
	UNION ALL
	SELECT 'incomplete', NULL, NULL, 0 FROM "pool" WHERE rest < 5
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."roster_deployed_headcount"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."roster_deployed_headcount"() TO "pm_app";--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_roster_definer";--> statement-breakpoint
ALTER FUNCTION "public"."roster_deployed_headcount"() OWNER TO "pm_roster_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_roster_definer";
