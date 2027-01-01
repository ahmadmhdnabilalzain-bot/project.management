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
- A confirmed swipe dated more than 5 minutes ahead of the server is ignored.
- Late: first arrival after 07:15. Absent: nothing by 09:00. One shift a project in release 1;
  these are product defaults (`DAY_RULES`), not legal values.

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
| `complete: false` and the warning `attendance presence cut at the swipe limit` | The span holds more swipes than one answer reads. The log line names the project and company.                                                                      |
| A person who swiped is not on the muster                                       | Look at the event in the event list: `unverified` (then they are under `unconfirmed`), older than 16 hours, or dated ahead of the server (check the device clock). |
| A name is missing                                                              | The caller's company does not hold the worker.                                                                                                                     |
| `400 CURSOR_INVALID` on `presence`                                             | The cursor belongs to another person, company or project, or was changed. Start from the first page.                                                               |
| Nobody absent                                                                  | Before the cutoff (`due: false`), or not a working day (`workingDay: false`).                                                                                      |
