# Responsibility matrix

Which company answers for a trade or a work package, optionally in one zone. Design:
`docs/design/responsibility-matrix.md`; section 14 lists what is not built yet.

| File                           | Holds                                                               |
| ------------------------------ | ------------------------------------------------------------------- |
| `responsibility.ranking.ts`    | The ranking rule, pure: package before trade, then depth, then zone |
| `responsibility.service.ts`    | Who may read and write, reference checks, audit                     |
| `responsibility.repository.ts` | The only reads and writes of `responsibility_rows`                  |
| `responsibility.port.ts`       | `ResponsibilityResolver`, what other modules use                    |
| `responsibility.directory.ts`  | The names and choices the screen needs (`GET .../directory`)        |

## Troubleshooting a raise that was routed wrongly or refused

- The log line `Blocker raised` carries `routingSource` (`matrix` or `manual`) and, when the raiser
  named another company, `matrixSuggestedOrgId`. The audit event holds both as hashes only.
- A raise routed by the matrix answers with `routing.rowId`: read that row.
- `GET /v1/projects/{projectId}/responsibility-rows/resolve?kind=blocker_holder&tradeId=…`
  answers with the outcome and the rows that tie.
- The screen shows a dash for a name: the directory holds only what the caller's rows refer to,
  and everything else only for a caller who may edit.
- A row is ignored when its company is not active on the project or its package or zone was removed.
