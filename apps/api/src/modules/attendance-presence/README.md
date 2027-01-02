# attendance-presence

Who is on site, who is late or absent, and the manpower of a day (M10-3a). Design:
`docs/design/06-site-attendance.md` section 9. Everything is computed on read from the events; the
module owns no table.

## Routes

All under `/v1/projects/{projectId}/attendance/`, permission `attendance_event:view`.

| Route               | Answers                                                                              |
| ------------------- | ------------------------------------------------------------------------------------ |
| `GET presence`      | The people inside now, newest arrival first, paged.                                  |
| `GET muster`        | The emergency list: accounted for, low assurance, and arrivals nobody has confirmed. |
| `GET late?day=`     | The caller's own workers whose first arrival was after the grace period.             |
| `GET absent?day=`   | The caller's own workers with no confirmed arrival, once the cutoff has passed.      |
| `GET manpower?day=` | The caller's own workers who arrived, by employer and trade.                         |

## Who sees what

- Every read runs as the caller's organisation, so row security gives it only the events that
  organisation is granted.
- A name is given only for a worker the organisation holds. Another company's worker recorded at its
  gate has `person: null`.
- A developer or a consultant gets no event and no name of another company. Counts for them come from
  the headcount route.

## Rules (`day-rules.ts`)

- Only a confirmed swipe counts. A waiting arrival is shown on the muster and never counted.
- A day is the UAE calendar day. A person whose last confirmed swipe of the past 16 hours is `in`
  is inside, so a night shift stays inside past midnight.
- The emergency list drops nobody when the shift ends: it keeps them for `musterKeepDays` (7) with
  `noExitRecorded: true`, shown as "No exit recorded since". The older days are read under their own
  limit. The live list and the counts still use 16 hours.
- A person's `deviceName` is the gate of that swipe, also another company's: the holder of a worker
  needs it in an emergency. Only the `gates` health list is limited to the caller's own devices.
- A confirmed swipe dated more than 5 minutes ahead of the server is ignored.
- A gate heard from more than 15 minutes ago, or never, is `silent` on the muster, and the muster is
  then `complete: false`. `gates` lists the active devices the caller's company runs, with
  `lastReceivedAt`; silent gates of other companies are only counted (`otherSilentGates`).
- `lastReceivedAt` moves only for a batch with new swipes: a signed batch has no age limit, so one
  sent again proves nothing. There is no heartbeat yet, so a gate where nobody passes reads as
  silent: an alarm too many, never one too few.
- Late: first arrival after 07:15. Someone inside at midnight is not late only when their first
  swipe of the day is the way out.
- Absent: nothing by 09:00. One shift a project in release 1; these are product defaults
  (`DAY_RULES`), not legal values.

## Corrections

A correction is granted to the holder only. Another company's gate learns its direction and time
through `attendance_superseded()`, and nothing else, so its list is right too.

## Presence counts by company

`GET headcount` (module `attendance-headcount`) adds presence to the deployment counts, for every
party that may see counts.

- Other companies' numbers are those of the last full quarter hour (`asOf`). The database function
  `attendance_presence_counts()` chooses that instant and applies the small-count rule, so a hidden
  number is `null`, never zero, and never reaches the application.
- `own` is the caller's own workers, live and exact.
- A number that looks wrong: check `asOf` first, then whether a second holding company deploys
  people there (that hides small remainders).

## Troubleshooting

| Symptom                                                                        | Cause and check                                                                                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Muster `complete: false` with a `silent` gate                                  | Nothing accepted from that device for 15 minutes: check its power and network, then the ingest rejections in the log by `deviceId`.                                |
| `complete: false` and the warning `attendance presence cut at the swipe limit` | The span holds more swipes than one answer reads. The log line names the project and company.                                                                      |
| A person who swiped is not on the muster                                       | Look at the event in the event list: `unverified` (then they are under `unconfirmed`), older than 7 days, or dated ahead of the server (check the device clock).   |
| A name is missing                                                              | The caller's company does not hold the worker.                                                                                                                     |
| `400 CURSOR_INVALID` on `presence`                                             | The cursor belongs to another person, company or project, or was changed. Start from the first page.                                                               |
| Nobody absent                                                                  | Before the cutoff (`due: false`), or not a working day (`workingDay: false`).                                                                                      |
