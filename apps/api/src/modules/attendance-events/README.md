# Attendance events (M10-2a)

One arrival or departure. A device's is made from its inbox row by
`pm_grants.record_attendance_event()` in the ingest transaction; one typed by hand has no device
and is made by `pm_grants.record_manual_attendance()` for the holder of the worker. No running role
inserts, changes or deletes an event. Design:
`docs/design/06-site-attendance.md` sections 2.5 and 6, and `docs/design/named-people-privacy.md`.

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

A company reads only its own attendance grants (`grant_own_attendance`): a grant names the
company and, through the record id, the time of the swipe.

## Entries typed by hand

| Route                             | Permission                 | What it does                                       |
| --------------------------------- | -------------------------- | -------------------------------------------------- |
| `POST .../attendance/events`      | `attendance_event:create`  | The holder types an entry; it waits (`unverified`) |
| `POST .../events/{id}/cosign`     | `attendance_event:approve` | A second person confirms or refuses it, once       |
| `GET .../attendance/review-queue` | `attendance_review:view`   | The holder's waiting entries, oldest first         |

- Reasons are closed lists (`vocabulary.ts`). `WRONG_RECORD` names the event it corrects, which
  stays as it was. An event has at most one confirmed correction (the second co-signature answers
  409). Whatever counts presence must skip an event once its correction is confirmed.
- `effectiveState` is what counts: the stored `verification`, overridden by the decision.
- Both writes need an `Idempotency-Key`; the stored answer holds no name.

Not built yet:

- A file on an entry: it needs an attachable record type of its own.
- Decisions on unverified events of a device, a swipe keyed by hand on a device included: who
  keyed it is not recorded, so they stay unverified.
- "Nobody co-signs an entry about themselves": nothing links a user to a worker.
- Escalation and notifications of entries that wait.

## Troubleshooting

| Symptom                                    | Cause and check                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 400 `CURSOR_INVALID`                       | The cursor was given to another person, company, project, day or list, or is older than a day. Read the first page again.                                                                                                                                                |
| An event is `unverified`                   | `unverifiedReason` says why. The first reason that applies wins, in the order of `vocabulary.ts`.                                                                                                                                                                        |
| Every event is `LIST_STALE`                | A managed device sends `listState: "stale"` or none at all.                                                                                                                                                                                                              |
| `WORKER_UNMAPPED`                          | `workerReference` is not the id of a worker with an assignment on this project.                                                                                                                                                                                          |
| Nobody else sees a record-only gate        | `no_stand_in_reason` on the row: `NO_MAIN_CONTRACTOR`, `SEVERAL_MAIN_CONTRACTORS` (the enroller has left or was not recorded) or `OTHER_MAIN_CONTRACTOR`.                                                                                                                |
| `pm.attendance.events.ungranted` rises     | Events nobody may read: the log line `attendance events ingested` with `withoutGrant` above 0 names the device. Give the gate an owner, enroller or single main contractor that takes part.                                                                              |
| A swipe is missing, the next one `SEQ_GAP` | A time that does not exist or is before 2000 is refused and leaves no row. Find the log line `attendance events ingested` for the device with `refusedForTime` above 0; `firstRefusedSeq` is the missing number, just before the `SEQ_GAP`. Set the clock of the device. |
| Ingest fails with `GR009`                  | An event committed with no originator although it has a holder or an acting company.                                                                                                                                                                                     |
| Ingest or a grant fails with `GR018`       | A developer or consultant was about to be granted an event of another company's person (`guard_named_person_grant`).                                                                                                                                                     |
| A grant on an event fails with `GR004`     | The event does not exist, or it has no originator and takes no grant.                                                                                                                                                                                                    |
| Removing a company is refused (`GR015`)    | It alone holds some events (0035). The host names who receives them: `POST .../participants/{participantId}/removal`.                                                                                                                                                    |
| Typing answers `REFERENCE_INVALID`         | The company does not hold the worker, or no assignment covers that day; or the corrected event is not of this worker.                                                                                                                                                    |
| Co-signing answers `FORBIDDEN`             | The caller typed the entry, lacks `attendance_event:approve`, or the event came from a device.                                                                                                                                                                           |
| A stored inbox row has no event            | It was stored before M10-2a. There is no backfill.                                                                                                                                                                                                                       |
