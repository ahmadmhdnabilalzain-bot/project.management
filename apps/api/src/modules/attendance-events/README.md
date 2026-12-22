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
| Developer or consultant that does not hold the worker | refused (`GR015`) | no            |

`GET /v1/projects/{projectId}/attendance/events` needs `attendance_event:view`, which only
contractor-side roles hold, and row security then limits the rows.

## Troubleshooting

| Symptom                         | Cause and check                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| An event is `unverified`        | `unverifiedReason` says why. The first reason that applies wins, in the order of `vocabulary.ts`.               |
| Every event is `LIST_STALE`     | The device sends no `listState: "fresh"`.                                                                       |
| `WORKER_UNMAPPED`               | `workerReference` is not the id of a worker with an assignment on this project.                                 |
| Ingest fails with `GR009`       | An event committed with no originator. The function checks this itself; a change to it lost the check.          |
| Removing a company is refused   | It is the only originator of its events (0035). Hand the records over first (`docs/design/party-hand-over.md`). |
| A stored inbox row has no event | It was stored before M10-2a. There is no backfill.                                                              |
