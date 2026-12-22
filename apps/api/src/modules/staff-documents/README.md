# Staff and company documents

Design: [`docs/design/staff-and-company-documents.md`](../../../../../docs/design/staff-and-company-documents.md).
Research behind the seed: [`uae-staff-and-company-documents.md`](../../../../../docs/product/research/uae-staff-and-company-documents.md).

## What is here (slice M11-1a)

| File                                 | Holds                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `seed/document-types.v1.json`        | The 49 document types: 12 person, 24 certificates, 13 company              |
| `seed/staff-roles.v1.json`           | 26 staff roles covering the research's 22 positions, plus project director |
| `seed/document-requirements.v1.json` | The baseline and the documents each role adds                              |
| `catalogue.ts`                       | Validates the three files when the module loads                            |
| `seed-catalogue.ts`                  | `seedStaffDocumentCatalogue(tx, tenantId)`, the first fill of a tenant     |
| `staff-documents.schema.ts`          | `document_type`, `staff_role`, `document_requirement` (class TEN)          |

No routes, person records or documents yet.

## Rules for the seed

- `basis` and `legalBasis` are `law` only where the research says so. A claim nobody verified is
  `unverified`, and an unverified requirement is always `advisory`, so it never blocks a person.
- `sourceRef` is a page the research read. It is null otherwise.
- `severity` changes a status only for `blocking` and, for competency types, `conditional`
  (design section 4.3). `advisory` is counted in completeness only.
- `defaultAlertOffsetsDays` are product defaults, not legal deadlines. An empty list means the
  tenant default applies; a type without an expiry never alerts.
- Arabic names are drafts until a native reader has reviewed them.
- A change to the files is a new `catalogueVersion`. Upgrading a tenant that already has people
  is a matrix write (design section 4.6) and needs the re-evaluation slice first.

## For the Arabic reader

Every `nameAr` in the three seed files needs a check. The 12 person document names come from the
research (itself unreviewed). The 24 certificate names, the 13 company document names and the 26
role names were drafted in slice M11-1a and have no source.

## Who calls the seed

Tenant creation does not exist in the code yet. The slice that creates a tenant (and the demo
seed) calls `seedStaffDocumentCatalogue` inside `withTenant`. Running it again adds only what is
missing and never changes a row.

## Troubleshooting

| Symptom                                                      | Look at                                                                       |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| The API does not start, `Seed catalogue: ...` or a zod error | The seed file the message names                                               |
| A tenant has no document types                               | Whether tenant set-up called the seed; its return value counts the rows added |
| `document_requirement_law_locked`                            | Someone tried to remove or relax a `law` row                                  |
