# Roster

Who works on a project. Design:
[`staff-and-company-documents.md`](../../../../../docs/design/staff-and-company-documents.md)
section 2.5 and [`named-people-privacy.md`](../../../../../docs/design/named-people-privacy.md).

## What is here (slices M11-4a and M11-4b)

| Table            | Class | Holds                                                   |
| ---------------- | ----- | ------------------------------------------------------- |
| `trade`          | TEN   | Site trades; 17 seeded, rows are retired, never deleted |
| `worker`         | PRV   | Name, employer, status. No wage, no identity number     |
| `project_person` | PRV   | A worker on a project, in a trade, from a date          |

The database makes a `person_record` with every new `worker` (staff documents, M11-2a), so HR
completes that record and nobody enters a person twice.

| Route (under `/v1/projects/{projectId}`) | Permission                  | Answers                             |
| ---------------------------------------- | --------------------------- | ----------------------------------- |
| `GET /people`                            | `worker:view`               | The caller's own people, with names |
| `POST /people`                           | `worker:create`             | The new assignment, ids only        |
| `PATCH /people/{projectPersonId}`        | `worker:edit`               | The changed assignment, ids only    |
| `POST /people/{id}/end`                  | `worker:offboard`           | The person has left the site        |
| `GET /trades`                            | `worker:view`               | Trades in use, by code              |
| `GET /attendance/headcount`              | `attendance_headcount:view` | Deployed today by company and trade |

Only the list carries names, so that no name is kept in the idempotency store. Audit events
(`roster.person.added`, `roster.person.changed`, `roster.person.ended`) hold ids, dates and codes. Nothing deletes:
an assignment is ended, and ending asks for `worker:offboard`. `PATCH` (`worker:edit`) takes no
`status: ended`, no `toDate` in the past, and nothing that takes someone off the site today:
back to `planned`, a later `fromDate`, or today as a new last day (`roster.on-site.ts`). The end
route takes no day after today: a planned last day is set by `PATCH`.

The headcount route belongs to the attendance module (`modules/attendance-headcount`), so it is
off when attendance is off; its data comes from `roster_deployed_headcount()`, which decides what may be published
(named-people-privacy.md section 5). It counts `active` assignments that cover
today, of `active` workers, for companies still on the project.

`seedTrades` is the first fill of an installation (provisioning connection);
`seedDemoRoster` puts the 40 demo workers on the demo project (application role).

## Who holds a record

`owner_org_id` is the only organisation that reads or writes it: the employer, or a main
contractor of the project for a record-only employer (RULINGS §14). Set `app.party_org_id`
to that organisation. Any company with logins may hold its own employees. Nobody gets a row
of another company's people, whatever permission it has.

A company that is record-only on a project but has a login on another cannot be put on the
first project at all: the worker rule wants it to hold its own people, the assignment rule
does not let it. This fails closed.

The triggers lock the appointments they read, so a change of access mode or status waits. An
appointment **inserted** at the same moment is not locked. One on the same project is caught by
`project_person_holder_rule` if it commits before the assignment is written, and otherwise by the
next write of that assignment (ending it is always allowed). One on another project is not caught
until the next new worker of that company (`worker_holder_rule`): the same state as an appointment
added later, where records the main contractor already holds stay with it.

## Troubleshooting

| Symptom                        | Look at                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| A query returns no people      | `app.party_org_id` and `app.project_id` in the transaction         |
| `worker_holder_rule`           | The employer's appointments: record-only needs a main contractor   |
| `project_person_holder_rule`   | The employer's and the holder's appointments on **this** project   |
| `project_person_worker_fk`     | The assignment's employer or holder differs from the worker's      |
| `project_person_open_unique`   | The worker already has an assignment here that is not `ended`      |
| `permission denied` on `trade` | The application only reads trades; `seedTrades` needs provisioning |
| 400 `CURSOR_INVALID`           | The `cursor` was not taken from the previous answer's `Link`       |
| A company is not in the counts | Under five people: it is in `others`, or `incomplete` is true      |
| Headcount answers 500          | The role `pm_roster_definer` or the function is missing: run the   |
|                                | role script, then the migrations                                   |
