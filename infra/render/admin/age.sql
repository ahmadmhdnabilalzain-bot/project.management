-- Demo only (`admin.sh age`, which checks the demo's mark first): some submittals that still wait
-- were "sent" days or weeks ago, so that a showing has waiting times and late reviews. A record
-- dates itself when it is made, and data.py can only make them today.
--
-- Only what waits, carries no signature, is in its first round and was entered within the last
-- twelve hours: a second run finds nothing. All dates of one submittal move by the same time, so
-- it stays consistent in itself. The new due date is a working day of the tenant, the same on the
-- step and on the revision, and nothing is sent on a Sunday. Signed records and the audit log are not touched: the log still
-- says the day each was typed in. The product forbids a sent revision, its files and its review due
-- date to change, so those three guards, and the one that keeps the (unsigned) decision of the
-- contractor's check, are off inside this transaction.
BEGIN;
SET LOCAL ROLE pm_migrator;
SELECT set_config('app.tenant_id', '10000000-0000-4000-8000-000000000001', true),
       set_config('app.project_id', '20000000-0000-4000-8000-000000000001', true) \g /dev/null
-- The mark of a demo is in the data: this file asks for it itself, whoever runs it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM tenants WHERE id = '10000000-0000-4000-8000-000000000001'
                 AND name = 'Cedar Plateau (demo)') THEN
    RAISE EXCEPTION 'this database does not hold the demo: nothing changed';
  END IF;
END $$;
CREATE TEMPORARY TABLE demo_forced ON COMMIT DROP AS
  SELECT oid::regclass AS relation FROM pg_class
   WHERE relnamespace = 'public'::regnamespace AND relforcerowsecurity;
DO $$ DECLARE item regclass;
BEGIN
  FOR item IN SELECT relation FROM demo_forced LOOP
    EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', item);
  END LOOP;
END $$;
-- How each guard is switched on now, to put it back exactly so: one of them is ENABLE ALWAYS.
CREATE TEMPORARY TABLE demo_guard ON COMMIT DROP AS
  SELECT tgrelid::regclass AS relation, tgname AS name, tgenabled AS mode FROM pg_trigger
   WHERE (tgrelid, tgname) IN (
     ('submittal_revisions'::regclass, 'submittal_revisions_evidence'),
     ('submittal_revisions'::regclass, 'submittal_review_due_is_kept'),
     ('submittal_files'::regclass, 'submittal_files_follow_revision'),
     ('grt_workflow_decision'::regclass, 'grt_workflow_decision_append_only'));
ALTER TABLE submittal_revisions DISABLE TRIGGER submittal_revisions_evidence;
ALTER TABLE submittal_revisions DISABLE TRIGGER submittal_review_due_is_kept;
ALTER TABLE submittal_files DISABLE TRIGGER submittal_files_follow_revision;
ALTER TABLE grt_workflow_decision DISABLE TRIGGER grt_workflow_decision_append_only;

-- Days since sending: four are past the fourteen days of a review, the rest are on their way.
CREATE TEMPORARY TABLE demo_waiting ON COMMIT DROP AS
  WITH waiting AS (
    SELECT r.id AS revision, r.submittal_id AS submittal, r.workflow_instance_id AS instance,
           r.tenant_id,
           -- The day the record is due: stored once it reached the consultant, else the open step's.
           coalesce(r.review_due_on,
             (SELECT (min(p.due_at) AT TIME ZONE 'Asia/Dubai')::date FROM grt_workflow_step p
               WHERE p.instance_id = r.workflow_instance_id AND p.decided_at IS NULL)) AS due_on,
           s.ref
      FROM submittal_revisions r
      JOIN submittals s ON s.id = r.submittal_id
     WHERE r.state = 'in_review' AND r.revision_no = 1
       AND r.submitted_at > now() - interval '12 hours'
       AND NOT EXISTS (SELECT FROM grt_workflow_decision d
                        WHERE d.instance_id = r.workflow_instance_id
                          AND d.signature_event_id IS NOT NULL)
  ), numbered AS (
    -- The long waits go to records that have a due date to be late against.
    SELECT waiting.*,
           (ARRAY[23, 9, 6, 3, 19, 11, 5, 2, 17, 8, 4, 1, 16, 7, 3, 2, 12, 1])
             [(row_number() OVER (ORDER BY due_on IS NULL, md5(ref)) - 1) % 18 + 1] AS days
      FROM waiting
  )
  SELECT w.revision, w.submittal, w.instance,
         make_interval(days => moved.days) AS age,
         w.due_on - moved.days < (now() AT TIME ZONE 'Asia/Dubai')::date AS is_late
    FROM numbered w
   CROSS JOIN LATERAL (
     -- The number of days nearest the wanted one, on the same side of the 14 days of a review,
     -- that puts the due date on a working day.
     SELECT coalesce((
       SELECT a FROM generate_series(0, w.days + 14) AS a
        WHERE w.due_on IS NULL OR (
          NOT extract(isodow FROM w.due_on - a)::smallint = ANY (coalesce(
                (SELECT c.weekend_days FROM tenant_calendar c WHERE c.tenant_id = w.tenant_id),
                '{6,7}'::smallint[]))
          AND NOT EXISTS (SELECT FROM tenant_calendar_holiday h
                           WHERE h.tenant_id = w.tenant_id AND h.holiday_date = w.due_on - a)
          AND extract(isodow FROM (now() AT TIME ZONE 'Asia/Dubai')::date - a) <> 7)
        ORDER BY (a > 14) <> (w.days > 14), abs(a - w.days), a
        LIMIT 1), w.days) AS days
   ) AS moved;

UPDATE submittals t SET created_at = t.created_at - w.age
  FROM demo_waiting w WHERE t.id = w.submittal;
UPDATE submittal_revisions t
   SET created_at = t.created_at - w.age, submitted_at = t.submitted_at - w.age,
       review_due_on = (t.review_due_on - w.age)::date
  FROM demo_waiting w WHERE t.id = w.revision;
UPDATE submittal_files t SET created_at = t.created_at - w.age
  FROM demo_waiting w WHERE t.submittal_revision_id = w.revision;
UPDATE grt_workflow_instance t SET created_at = t.created_at - w.age
  FROM demo_waiting w WHERE t.id = w.instance;
UPDATE grt_workflow_step t
   SET created_at = t.created_at - w.age, opened_at = t.opened_at - w.age,
       due_at = t.due_at - w.age, decided_at = t.decided_at - w.age
  FROM demo_waiting w WHERE t.instance_id = w.instance;
UPDATE grt_workflow_decision t SET decided_at = t.decided_at - w.age
  FROM demo_waiting w WHERE t.instance_id = w.instance;
UPDATE grt_workflow_timer t SET created_at = t.created_at - w.age, fire_at = t.fire_at - w.age
  FROM demo_waiting w WHERE t.instance_id = w.instance;
UPDATE work_item t SET created_at = t.created_at - w.age, due_at = t.due_at - w.age,
       closed_at = t.closed_at - w.age
  FROM demo_waiting w WHERE t.instance_id = w.instance;
SELECT format('%s waiting submittals moved back, %s of them past their due date',
              count(*), count(*) FILTER (WHERE is_late)) FROM demo_waiting;

SET CONSTRAINTS ALL IMMEDIATE;
DO $$ DECLARE guard record;
BEGIN
  FOR guard IN SELECT relation, name, mode FROM demo_guard LOOP
    EXECUTE format('ALTER TABLE %s %s TRIGGER %I', guard.relation,
      CASE guard.mode WHEN 'A' THEN 'ENABLE ALWAYS' WHEN 'R' THEN 'ENABLE REPLICA'
        WHEN 'D' THEN 'DISABLE' ELSE 'ENABLE' END, guard.name);
  END LOOP;
END $$;
DO $$ DECLARE item regclass;
BEGIN
  FOR item IN SELECT relation FROM demo_forced LOOP
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', item);
  END LOOP;
END $$;
COMMIT;
