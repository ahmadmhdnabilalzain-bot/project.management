# Company accounts

Each company's own books (design `docs/design/company-accounts.md`, slice A2b). The rules of
double entry live in `@pm/ledger`; this module keeps the rows and the routes.

| File                  | Holds                                            |
| --------------------- | ------------------------------------------------ |
| `books.schema.ts`     | The tables, their checks and row-security rules  |
| `chart-template.ts`   | The construction chart a company starts from     |
| `books.contract.ts`   | Request and response shapes                      |
| `books.routes.ts`     | The routes, under `/v1/organisations/{id}/books` |
| `books.controller.ts` | HTTP transport, permissions                      |
| `books.service.ts`    | Opening and reading the books                    |
| `account.service.ts`  | The chart of accounts                            |

- Every table is class PRV with no project line: only the owning company reads it, not the client,
  the consultant or the host.
- Every route is a company route: a finance role held in the company is what counts.
- Logs and the audit log carry ids and versions, never a code, a name or an amount.
- There is no delete: an account is closed.
