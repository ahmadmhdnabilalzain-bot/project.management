# Attendance events (M10-2a)

One arrival or departure per inbox row, made by `pm_grants.record_attendance_event()` in the
ingest transaction. No running role inserts, changes or deletes an event. Design:
`docs/design/06-site-attendance.md` section 2.5 and `docs/design/named-people-privacy.md`.

## Who reads an event

| Company                                               | Grant             | Sees the name |
| ----------------------------------------------------- | ----------------- | ------------- |
| Holds the worker                                      | `originator`      | yes           |
| Acts for the device, not developer or consultant      | `addressee`       | no            |
| Acts for the device, the reference is nobody          | `originator`      | there is none |
| Developer or consultant that does not hold the worker | refused (`GR018`) | no            |

The company acting for a device is its owner while the owner takes part with a login. For a
record-only or removed owner it is the company that enrolled the device, else the one main
contractor, else nobody (`no_stand_in_reason` says why). Owner, enroller and main contractor act
while `active` or `suspended`, never while only invited. A worker whose holder was removed from the
project is nobody on it.

**An event nobody may read.** With no holder and nobody acting, the event is stored (attendance is
evidence for pay) with no grant: no company reads it, it blocks no removal, and no grant can be
added later, and a hand-over does not reach it, since nobody holds it. Each one is counted: `withoutGrant` on the ingest log
line and the metric `pm.attendance.events.ungranted`.

An event's id starts with its device time, so the list walks the caller's own grants newest first
and stops at the page.

`GET /v1/projects/{projectId}/attendance/events` needs `attendance_event:view`, which only
contractor-side roles hold, and row security then limits the rows.

## Troubleshooting

| Symptom                                    | Cause and check                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An event is `unverified`                   | `unverifiedReason` says why. The first reason that applies wins, in the order of `vocabulary.ts`.                                                                                                                                                                        |
| Every event is `LIST_STALE`                | A managed device sends `listState: "stale"` or none at all.                                                                                                                                                                                                              |
| `WORKER_UNMAPPED`                          | `workerReference` is not the id of a worker with an assignment on this project.                                                                                                                                                                                          |
| Nobody else sees a record-only gate        | `no_stand_in_reason` on the row: `NO_MAIN_CONTRACTOR`, `SEVERAL_MAIN_CONTRACTORS` (the enroller has left or was not recorded) or `OTHER_MAIN_CONTRACTOR`.                                                                                                                |
| `pm.attendance.events.ungranted` rises     | Events nobody may read: the log line `attendance events ingested` with `withoutGrant` above 0 names the device. Give the gate an owner, enroller or single main contractor that takes part.                                                                              |
| A swipe is missing, the next one `SEQ_GAP` | A time that does not exist or is before 2000 is refused and leaves no row. Find the log line `attendance events ingested` for the device with `refusedForTime` above 0; `firstRefusedSeq` is the missing number, just before the `SEQ_GAP`. Set the clock of the device. |
| Ingest fails with `GR009`                  | An event committed with no originator although it has a holder or an acting company.                                                                                                                                                                                     |
| Ingest or a grant fails with `GR018`       | A developer or consultant was about to be granted an event of another company's person (`guard_named_person_grant`).                                                                                                                                                     |
| A grant on an event fails with `GR004`     | The event does not exist, or it has no originator and takes no grant.                                                                                                                                                                                                    |
| Removing a company is refused (`GR015`)    | It alone holds some events (0035). The host names who receives them: `POST .../participants/{participantId}/removal`.                                                                                                                                                                  |
| A stored inbox row has no event            | It was stored before M10-2a. There is no backfill.                                                                                                                                                                                                                       |
