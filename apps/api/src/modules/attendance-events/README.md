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
contractor, else nobody (`no_stand_in_reason` says why). A worker whose holder was removed
from the project is nobody on it.

`GET /v1/projects/{projectId}/attendance/events` needs `attendance_event:view`, which only
contractor-side roles hold, and row security then limits the rows.

## Troubleshooting

| Symptom                                 | Cause and check                                                                                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An event is `unverified`                | `unverifiedReason` says why. The first reason that applies wins, in the order of `vocabulary.ts`.                                                         |
| Every event is `LIST_STALE`             | A managed device sends `listState: "stale"` or none at all.                                                                                               |
| `WORKER_UNMAPPED`                       | `workerReference` is not the id of a worker with an assignment on this project.                                                                           |
| Nobody else sees a record-only gate     | `no_stand_in_reason` on the row: `NO_MAIN_CONTRACTOR`, `SEVERAL_MAIN_CONTRACTORS` (the enroller has left or was not recorded) or `OTHER_MAIN_CONTRACTOR`. |
| Ingest rejects an event for its time    | `DEVICE_TIME_UNREPRESENTABLE`: the date does not exist or is before 2000. Set the clock of the device.                                                    |
| Ingest fails with `GR009`               | An event committed with no originator. The function checks this itself; a change to it lost the check.                                                    |
| Ingest or a grant fails with `GR018`    | A developer or consultant was about to be granted an event of another company's person. The guard refused it (`guard_named_person_grant`).                |
| Removing a company is refused (`GR015`) | It is the only originator of its events (0035). Hand the records over first (`docs/design/party-hand-over.md`).                                           |
| A stored inbox row has no event         | It was stored before M10-2a. There is no backfill.                                                                                                        |
