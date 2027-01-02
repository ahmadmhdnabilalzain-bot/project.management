# Plant

The plant register of `docs/design/06-plant-and-equipment-hire.md`, slice S1: machines, their
certificates and where they have stood.

## Rules

| Rule                                                                                                                                                                                          | Where                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A company records its own machines; a main contractor also those of a company without a login (L-061)                                                                                         | `plant.companies.ts`                                  |
| Only the keeper changes a machine: the company that registered it (`recorded_org_id`, never updated) while it is on the project, then the owner if it signs in, else the only main contractor | `plant.companies.ts`                                  |
| Which examinations certify which category (R-36)                                                                                                                                              | `PLANT_EXAMINATIONS` in `@pm/contracts`               |
| Certification is derived from the certificates and the day in the UAE, never stored                                                                                                           | `domain/certification.ts`                             |
| A machine that needs a certificate is not put to work without one in date and confirmed                                                                                                       | `plant-asset.service.ts`, `move`                      |
| Somebody else than the recorder confirms, and only for exactly the files they looked at, each passed by its check; the audit event names them                                                 | `plant-certificate.service.ts`, also a database check |
| A certificate is never edited, and nothing is deleted                                                                                                                                         | grants of the migration                               |

## When something is wrong

- **A machine shows "missing" although a certificate is recorded:** its serial number or its type
  does not match the machine, or it was rejected. Compare the two in the machine's detail.
- **A refusal:** the log line `Authorization decision` names the permission; a `403` without that
  line means another company keeps the machine. If the company that registered it left, the owner has no
  login and two main contractors are on the project, nobody keeps it.
- **History:** every change is an audit event on `plant_asset` or `plant_certificate`.

## Not in this slice

Hire requests and condition reports, timesheets, lift plans, weather limits, QR codes, the list of
accredited inspection bodies and the warnings before a certificate runs out.
