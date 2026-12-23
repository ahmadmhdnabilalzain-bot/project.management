# Organisation chart

Who is who on a project: each company, its seats and the staff who hold them, with work contacts
and the gaps. Design: `docs/design/staff-and-company-documents.md` sections 2.8 and 7.

| File                      | Holds                                                               |
| ------------------------- | ------------------------------------------------------------------- |
| `org-chart.service.ts`    | Who may read and change, contact masking, gaps, audit               |
| `org-chart.repository.ts` | The only reads and writes of the three tables; it joins no worker   |
| `org-chart.schema.ts`     | `project_position`, `position_holder` (WSH), `position_requirement` |
| `seed-requirements.ts`    | Expected seats per type of company, run with the installation lists |

Rules that are easy to miss:

- A seat is for staff. The database refuses a trade or labour role, so no worker's name reaches a
  chart the client and the consultant read.
- A company changes its own seats and nobody else’s, the host included; the main contractor also
  those of a company without a login. A foreman is seated only as a person who signs in.

Not built yet: the gap notification (`compliance.chart_gap`), the history of past holders on
screen, the export to PDF, and the event `compliance.org_chart.changed.v1`.

A change that is refused: read the log line of the request. `403` is the permission or another
company's seat; `REFERENCE_INVALID` is a role that is not a staff role, or a person who is not
the company's own staff on the project.
