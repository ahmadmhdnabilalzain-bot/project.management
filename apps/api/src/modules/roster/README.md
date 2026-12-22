# Roster

Who works on a project. Design:
[`staff-and-company-documents.md`](../../../../../docs/design/staff-and-company-documents.md)
section 2.5 and [`named-people-privacy.md`](../../../../../docs/design/named-people-privacy.md).

## What is here (slice M11-4a)

| Table            | Class | Holds                                                   |
| ---------------- | ----- | ------------------------------------------------------- |
| `trade`          | TEN   | Site trades; 17 seeded, rows are retired, never deleted |
| `worker`         | PRV   | Name, employer, status. No wage, no identity number     |
| `project_person` | PRV   | A worker on a project, in a trade, from a date          |

No routes yet. `seedTrades` is the first fill of an installation (provisioning connection);
`seedDemoRoster` puts the 40 demo workers on the demo project (application role).

## Who holds a record

`owner_org_id` is the only organisation that reads or writes it: the employer, or a main
contractor of the project for a record-only employer (RULINGS §14). Set `app.party_org_id`
to that organisation. Any company with logins may hold its own employees. Nobody gets a row
of another company's people, whatever permission it has.

A company that is record-only on a project but has a login on another cannot be put on the
first project at all: the worker rule wants it to hold its own people, the assignment rule
does not let it. This fails closed.

## Troubleshooting

| Symptom                        | Look at                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| A query returns no people      | `app.party_org_id` and `app.project_id` in the transaction         |
| `worker_holder_rule`           | The employer's appointments: record-only needs a main contractor   |
| `project_person_holder_rule`   | The employer's and the holder's appointments on **this** project   |
| `project_person_worker_fk`     | The assignment's employer or holder differs from the worker's      |
| `project_person_open_unique`   | The worker already has an assignment here that is not `ended`      |
| `permission denied` on `trade` | The application only reads trades; `seedTrades` needs provisioning |
