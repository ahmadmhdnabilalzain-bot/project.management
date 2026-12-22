-- P-POOL, who a published count may be worked out by (docs/design/named-people-privacy.md section 5).
--
-- Replaces roster_deployed_headcount() of 0040. A line (a company, a trade of a company, "other
-- trades", "other employers") is safe when it holds at least five and either one holding
-- organisation put all of it there, or at least five remain after the largest holder's share.
-- Before, only "other employers" looked at holders, and it was left out also when one holder put
-- all of it there. Owner, grants and the signature are unchanged.
--
-- Rollback: run the CREATE FUNCTION of 0040 again, as CREATE OR REPLACE. No data is changed.
CREATE OR REPLACE FUNCTION "public"."roster_deployed_headcount"()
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
	), "held" AS (
		SELECT org, holder, trade, count(DISTINCT worker_id)::integer AS n
		FROM "deployed" GROUP BY org, holder, trade
	), "companies" AS (
		SELECT org, sum(n)::integer AS total, sum(n) - max(n) AS rest
		FROM (SELECT org, holder, sum(n) AS n FROM "held" GROUP BY org, holder) AS h
		GROUP BY org
	), "shown" AS (
		-- A company with a line of its own. The others fold into "other employers".
		SELECT org FROM "companies" WHERE total >= 5 AND (rest = 0 OR rest >= 5)
	), "cells" AS (
		SELECT h.org, h.trade, sum(h.n)::integer AS n,
			sum(h.n) < 5 OR sum(h.n) - max(h.n) BETWEEN 1 AND 4 AS hidden
		FROM "held" h JOIN "shown" USING (org)
		GROUP BY h.org, h.trade
	), "ordered" AS (
		-- Trades that may not stand alone first, then the smallest.
		SELECT org, trade, n, hidden,
			row_number() OVER (PARTITION BY org ORDER BY hidden DESC, n, trade) AS position
		FROM "cells"
	), "prefixes" AS (
		-- What "other trades" would hold, by holder, if it took the trades up to each position.
		SELECT org, position, sum(n) AS total, sum(n) - max(n) AS rest
		FROM (
			SELECT o.org, o.position, h.holder, sum(h.n) AS n
			FROM "ordered" o
			JOIN "ordered" q ON q.org = o.org AND q.position <= o.position
			JOIN "held" h ON h.org = q.org AND h.trade = q.trade
			GROUP BY o.org, o.position, h.holder
		) AS by_holder
		GROUP BY org, position
	), "cuts" AS (
		-- "other trades" takes every hidden trade, then the next ones until it is safe itself. The
		-- whole company is safe, so there is always such a position.
		SELECT o.org,
			CASE WHEN count(*) FILTER (WHERE o.hidden) = 0 THEN 0 ELSE (
				SELECT min(p.position) FROM "prefixes" p
				WHERE p.org = o.org AND p.total >= 5 AND (p.rest = 0 OR p.rest >= 5)
					AND p.position >= (SELECT count(*) FROM "ordered" x WHERE x.org = o.org AND x.hidden)
			) END AS last_pooled
		FROM "ordered" o GROUP BY o.org
	), "published" AS (
		SELECT o.org, CASE WHEN o.position <= c.last_pooled THEN NULL ELSE o.trade END AS trade, o.n
		FROM "ordered" o JOIN "cuts" c USING (org)
	), "pool" AS (
		-- "other employers": the total, and what its largest holder cannot account for by itself.
		SELECT sum(n)::integer AS total, sum(n) - max(n) AS rest
		FROM (
			SELECT h.holder, sum(h.n) AS n FROM "held" h
			WHERE h.org NOT IN (SELECT org FROM "shown")
			GROUP BY h.holder
		) AS by_holder
	)
	SELECT 'trade', org, trade, sum(n)::integer FROM "published" GROUP BY org, trade
	UNION ALL
	SELECT 'others', NULL, NULL, total FROM "pool" WHERE total >= 5 AND (rest = 0 OR rest >= 5)
	UNION ALL
	-- total is NULL when no company is pooled: then neither row.
	SELECT 'incomplete', NULL, NULL, 0 FROM "pool" WHERE total < 5 OR rest BETWEEN 1 AND 4
$$;
