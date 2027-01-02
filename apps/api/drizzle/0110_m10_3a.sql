-- M10-3a, presence counts by company (docs/design/named-people-privacy.md sections 4 and 5, RULINGS
-- section 27): how many people of each company are on site now and were present today, for a party
-- that may read no name.
--
-- attendance_presence_counts() runs as pm_roster_definer and takes no argument: the scope comes
-- from the request settings and the instant is the last full quarter of an hour, so a caller can
-- neither choose a moment nor watch one arrival. The companies that get a line of their own are
-- those of roster_deployed_headcount(); a number is NULL, never zero, unless it holds at least five
-- and either only one organisation holds people there or five remain without the largest.
-- The counting itself is in attendance_presence_counts_at(timestamptz), which no running role may
-- execute, so that tests can set the instant.
--
--
-- attendance_superseded(uuid[]) answers, for events the calling company is granted, what a
-- confirmed correction made of them: direction and time, never a name, a reason or who typed it.
-- A correction is granted to the holder only, so without this another company's gate would keep
-- showing the swipe the holder put right.
--
-- attendance_devices.last_received_at is when a batch with new swipes last came from a gate, so the
-- muster can say that a gate is silent and the list may miss people.
--
-- Data: the new column is NULL on every device until it next sends; such a gate reads as silent.
-- Rollback: ALTER TABLE "attendance_devices" DROP COLUMN "last_received_at"; DROP FUNCTION "attendance_presence_counts"(), "attendance_presence_counts_at"(
-- timestamptz), "attendance_superseded"(uuid[]); DROP POLICY "roster_definer_read" ON
-- "attendance_event", "attendance_event_decision" and "record_party_grant"; REVOKE ALL ON those
-- tables FROM "pm_roster_definer".
-- Nothing changes with these three lines: they name the tables whose policies this draft changes,
-- which the schema check asks of a draft.
ALTER TABLE "attendance_devices" ADD COLUMN "last_received_at" timestamp with time zone;--> statement-breakpoint
GRANT UPDATE ("last_received_at") ON "attendance_devices" TO "pm_app";--> statement-breakpoint
-- The device guard of 0019, unchanged but for the new column among ingest's own.
CREATE OR REPLACE FUNCTION "attendance_device_acting_organisation"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  acting uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  device record;
  stops boolean;
BEGIN
  IF current_user <> 'pm_app' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'attendance_devices' THEN
    -- Everything but ingest's own three columns is a management write.
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'last_seq' - 'last_received_at' - 'updated_at'
        = to_jsonb(OLD) - 'last_seq' - 'last_received_at' - 'updated_at' THEN
      RETURN NEW;
    END IF;
    device := NEW;
    stops := TG_OP = 'UPDATE' AND NEW.status IN ('suspended', 'revoked');
  ELSE
    SELECT * INTO device FROM attendance_devices WHERE tenant_id = NEW.tenant_id AND id = NEW.device_id;
    stops := TG_OP = 'UPDATE' AND NEW.state = 'revoked';
  END IF;
  IF acting = device.owner_org_id THEN
    RETURN NEW;
  END IF;
  IF acting IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM participants AS main
       WHERE main.tenant_id = device.tenant_id AND main.project_id = device.project_id
         AND main.organisation_id = acting AND main.party_type = 'main_contractor'
         AND main.status = 'active' AND main.deleted_at IS NULL)
     AND EXISTS (
       SELECT 1 FROM participants AS employer
       WHERE employer.tenant_id = device.tenant_id AND employer.project_id = device.project_id
         AND employer.organisation_id = device.owner_org_id AND employer.access_mode = 'record_only'
         AND (stops OR (employer.status = 'active' AND employer.deleted_at IS NULL)))
     AND NOT EXISTS (
       SELECT 1 FROM participants AS employer
       WHERE employer.tenant_id = device.tenant_id AND employer.project_id = device.project_id
         AND employer.organisation_id = device.owner_org_id AND employer.access_mode <> 'record_only'
         AND employer.status = 'active' AND employer.deleted_at IS NULL)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the acting organisation may not manage this device'
    USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'attendance_device_acting_organisation';
END;
$$;--> statement-breakpoint
ALTER TABLE "attendance_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_event_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "record_party_grant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "roster_definer_read" ON "attendance_event" AS PERMISSIVE FOR SELECT TO "pm_roster_definer" USING ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "roster_definer_read" ON "attendance_event_decision" AS PERMISSIVE FOR SELECT TO "pm_roster_definer" USING ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "roster_definer_read" ON "record_party_grant" AS PERMISSIVE FOR SELECT TO "pm_roster_definer" USING ("record_party_grant"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_party_grant"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "record_type", "record_id", "org_id") ON "record_party_grant" TO "pm_roster_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "worker_id", "direction", "device_time", "received_at", "verification", "corrects_event_id") ON "attendance_event" TO "pm_roster_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "event_id", "decision", "decided_at") ON "attendance_event_decision" TO "pm_roster_definer";--> statement-breakpoint
-- row_kind: 'company' for a company with a line of its own, 'others' for the rest together.
CREATE FUNCTION "public"."attendance_presence_counts_at"(p_as_of timestamptz)
RETURNS TABLE ("row_kind" text, "organisation_id" uuid, "on_site" integer, "present_today" integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	WITH "scope" AS (
		SELECT nullif(current_setting('app.tenant_id', true), '')::uuid AS tenant,
			nullif(current_setting('app.project_id', true), '')::uuid AS project,
			-- The start of that day on the UAE calendar.
			date_trunc('day', p_as_of AT TIME ZONE 'Asia/Dubai') AT TIME ZONE 'Asia/Dubai' AS day_start,
			-- Event ids start with the device time, so a day and a shift back is a range of ids.
			lpad(to_hex((extract(epoch FROM p_as_of - interval '24 hours') * 1000)::bigint), 12, '0') AS hex
	), "published" AS (
		SELECT d.row_kind, d.organisation_id FROM public.roster_deployed_headcount() d
	), "deployed" AS (
		-- The same people as roster_deployed_headcount() counts.
		SELECT DISTINCT a.employer_org_id AS org, a.owner_org_id AS holder, a.worker_id
		FROM public.project_person a
		JOIN "scope" s ON a.tenant_id = s.tenant AND a.project_id = s.project
		JOIN public.worker w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id AND w.status = 'active'
		WHERE a.status = 'active'
			AND a.from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date
			AND (a.to_date IS NULL OR a.to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date)
			AND EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = a.tenant_id AND p.project_id = a.project_id
					AND p.organisation_id = a.employer_org_id
					AND p.status <> 'removed' AND p.deleted_at IS NULL
			)
	), "swipes" AS (
		-- What counted at that instant: nothing that arrived or was decided later.
		SELECT e.id, e.worker_id, e.direction, e.device_time
		FROM "scope" s
		JOIN public.attendance_event e ON e.tenant_id = s.tenant AND e.project_id = s.project
			AND e.id >= (substr(s.hex, 1, 8) || '-' || substr(s.hex, 9, 4) || '-0000-0000-000000000000')::uuid
		LEFT JOIN public.attendance_event_decision d
			ON d.tenant_id = e.tenant_id AND d.project_id = e.project_id AND d.event_id = e.id
			AND d.decided_at <= p_as_of
		WHERE e.worker_id IS NOT NULL AND e.device_time <= p_as_of AND e.received_at <= p_as_of
			AND (d.decision = 'confirmed' OR (d.decision IS NULL AND e.verification = 'verified'))
			AND NOT EXISTS (
				SELECT 1 FROM public.attendance_event c
				JOIN public.attendance_event_decision cd
					ON cd.tenant_id = c.tenant_id AND cd.project_id = c.project_id AND cd.event_id = c.id
				WHERE c.tenant_id = e.tenant_id AND c.project_id = e.project_id
					AND c.corrects_event_id = e.id AND cd.decision = 'confirmed' AND cd.decided_at <= p_as_of
			)
	), "state" AS (
		SELECT w.worker_id,
			bool_or(w.direction = 'in' AND w.device_time >= s.day_start) AS present_today,
			-- The last swipe of one shift (16 hours) says whether the person is inside.
			(array_agg(w.direction ORDER BY w.device_time DESC, w.id DESC)
				FILTER (WHERE w.device_time >= p_as_of - interval '16 hours'))[1] = 'in' AS on_site
		FROM "swipes" w CROSS JOIN "scope" s GROUP BY w.worker_id
	), "by_holder" AS (
		SELECT
			CASE WHEN shown.organisation_id IS NULL THEN 'others' ELSE 'company' END AS kind,
			shown.organisation_id AS org, d.holder,
			count(DISTINCT d.worker_id) FILTER (WHERE st.on_site)::integer AS on_site,
			count(DISTINCT d.worker_id) FILTER (WHERE st.present_today)::integer AS present_today
		FROM "deployed" d
		LEFT JOIN (SELECT DISTINCT organisation_id FROM "published" WHERE row_kind = 'trade') AS shown
			ON shown.organisation_id = d.org
		LEFT JOIN "state" st ON st.worker_id = d.worker_id
		-- "others" has a line only where its deployed count may be published.
		WHERE shown.organisation_id IS NOT NULL
			OR EXISTS (SELECT 1 FROM "published" WHERE row_kind = 'others')
		GROUP BY 1, 2, 3
	)
	-- "One holder" means one that holds people there, present or not: a second one with nobody
	-- present would otherwise tell the first that it has nobody.
	SELECT kind, org,
		CASE WHEN sum(on_site) >= 5 AND (count(*) = 1 OR sum(on_site) - max(on_site) >= 5)
			THEN sum(on_site)::integer END,
		CASE WHEN sum(present_today) >= 5 AND (count(*) = 1 OR sum(present_today) - max(present_today) >= 5)
			THEN sum(present_today)::integer END
	FROM "by_holder" GROUP BY kind, org
$$;--> statement-breakpoint
CREATE FUNCTION "public"."attendance_presence_counts"()
RETURNS TABLE ("as_of" timestamptz, "row_kind" text, "organisation_id" uuid, "on_site" integer, "present_today" integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT q.as_of, c.row_kind, c.organisation_id, c.on_site, c.present_today
	FROM (SELECT to_timestamp(floor(extract(epoch FROM now()) / 900) * 900) AS as_of) q
	LEFT JOIN LATERAL public.attendance_presence_counts_at(q.as_of) c ON true
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."attendance_presence_counts_at"(timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."attendance_presence_counts"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."attendance_presence_counts"() TO "pm_app";--> statement-breakpoint
CREATE FUNCTION "public"."attendance_superseded"(p_ids uuid[])
RETURNS TABLE ("event_id" uuid, "direction" text, "device_time" timestamptz, "held" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	WITH RECURSIVE "scope" AS (
		SELECT nullif(current_setting('app.tenant_id', true), '')::uuid AS tenant,
			nullif(current_setting('app.project_id', true), '')::uuid AS project,
			nullif(current_setting('app.party_org_id', true), '')::uuid AS party
	), "mine" AS (
		-- Only what the calling company is granted: nobody learns about other events.
		SELECT g.record_id AS id
		FROM "scope" s
		JOIN public.record_party_grant g ON g.tenant_id = s.tenant AND g.project_id = s.project
			AND g.org_id = s.party AND g.record_type = 'attendance_event' AND g.record_id = ANY (p_ids)
	), "confirmed" AS (
		SELECT c.corrects_event_id AS old_id, c.id AS new_id
		FROM "scope" s
		JOIN public.attendance_event c ON c.tenant_id = s.tenant AND c.project_id = s.project
			AND c.corrects_event_id IS NOT NULL
		JOIN public.attendance_event_decision d ON d.tenant_id = c.tenant_id AND d.project_id = c.project_id
			AND d.event_id = c.id AND d.decision = 'confirmed'
	), "chain" AS (
		-- A correction may itself be corrected: follow it to the one that stands.
		SELECT m.id AS first_id, c.new_id AS last_id FROM "mine" m JOIN "confirmed" c ON c.old_id = m.id
		UNION ALL
		SELECT ch.first_id, c.new_id FROM "chain" ch JOIN "confirmed" c ON c.old_id = ch.last_id
	)
	SELECT ch.first_id, e.direction, e.device_time,
		EXISTS (
			SELECT 1 FROM public.record_party_grant g
			WHERE g.tenant_id = s.tenant AND g.project_id = s.project AND g.org_id = s.party
				AND g.record_type = 'attendance_event' AND g.record_id = ch.last_id
		)
	FROM "chain" ch
	CROSS JOIN "scope" s
	JOIN public.attendance_event e ON e.tenant_id = s.tenant AND e.project_id = s.project AND e.id = ch.last_id
	WHERE NOT EXISTS (SELECT 1 FROM "confirmed" c WHERE c.old_id = ch.last_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."attendance_superseded"(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."attendance_superseded"(uuid[]) TO "pm_app";--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_roster_definer";--> statement-breakpoint
ALTER FUNCTION "public"."attendance_presence_counts_at"(timestamptz) OWNER TO "pm_roster_definer";--> statement-breakpoint
ALTER FUNCTION "public"."attendance_presence_counts"() OWNER TO "pm_roster_definer";--> statement-breakpoint
ALTER FUNCTION "public"."attendance_superseded"(uuid[]) OWNER TO "pm_roster_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_roster_definer";
