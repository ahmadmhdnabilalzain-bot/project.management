# Staff and company documents

Design: [`docs/design/staff-and-company-documents.md`](../../../../../docs/design/staff-and-company-documents.md).
Research behind the seed: [`uae-staff-and-company-documents.md`](../../../../../docs/product/research/uae-staff-and-company-documents.md).

## What is here (slices M11-1a and M11-1b)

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
- `sourceRef` is a page that was read. A `law` row must have one, and its `emirateProfile` must be
  one the page covers.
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

## What "blocking" means

`severity` is about eligibility for work only. A missing document never blocks an upload: it gives
a note.

## Who calls the seed

Tenant creation does not exist in the code yet. The slice that sets up an installation (and the
demo seed) calls `seedStaffDocumentCatalogue` inside `withTenant`, on a provisioning connection:
the database refuses a `system` row from the runtime role `pm_app`. Running it again adds only
what is missing and never changes a row. Its report lists `conflicts`: codes the tenant already
uses for a row of its own.

## Routes (M11-1b)

Under `/api/v1/compliance` (design section 8.2): `document-types` (list, create, change),
`staff-roles` (list), `requirements` (list, create, change, deactivate) and `settings` (read,
replace). Writes need `If-Match`; creates need `Idempotency-Key`.

| File                                                                                  | Holds                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `*.controller.ts`, `staff-documents.routes.ts`, `staff-documents.contract.ts`         | HTTP transport and shapes                         |
| `requirement.service.ts`, `requirement-changes.ts`                                    | Matrix writes and what kind of change each is     |
| `matrix-version.ts`                                                                   | Version locks, version stamps and the event EV-S7 |
| `document-type.service.ts`, `staff-role.service.ts`, `compliance-settings.service.ts` | The other reference data                          |

Rules that are easy to miss:

- A matrix write takes its **version lock before any row lock**: baseline, then company, then
  roles in ascending id. The re-evaluation slice takes the same locks shared.
- `compliance_settings.row_version` moves only when an administrator's field changes, so a matrix
  write never makes their `If-Match` stale.
- The settings belong to the installation: only the host's `tenant_admin` is given an owner on the
  write, so no `organisation_admin` can reach it.
- Nothing consumes `compliance.requirement_changed.v1` yet: the re-evaluation consumer (design
  section 4.6) comes with the person records.

## Who reads

`document_type:view` and `document_requirement:view` lists use `@RequireReference`, not a resource:
they belong to no project, so `decideReference` (`@pm/policy`) answers. Type names: every active
member. Matrix and staff roles: whoever holds the permission through any role, a company role or a
role on any of the person's project seats for the acting company.

Type and requirement writes and the settings are company routes (`@CompanyRoute`): they act for the
chosen company, where project roles count for nothing. A refused type or requirement write answers
403 to whoever may read that list and 404 to everyone else (`@CompanyRoute({ visibleTo })`,
AC-SD-32); the settings keep the company decision's own answer.

A later catalogue version that states a law wins over the tenant's row (`seed-law-rows.ts`).
A newer version that states a held law row stricter or from another source updates it too, never to
a weaker severity. The seed report lists `lawRows`, `inactiveRequirements` and `reactivatedTypes`.

## Troubleshooting

| Symptom                                                      | Look at                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| The API does not start, `Seed catalogue: ...` or a zod error | The seed file the message names                                                                               |
| A tenant has no document types                               | Whether tenant set-up called the seed; its return value counts the rows added                                 |
| `document_requirement_law_locked`                            | Someone tried to remove or relax a `law` row                                                                  |
| `staff_documents_system_row`                                 | The runtime role tried to write a `system` row, or the seed ran on the app connection                         |
| `Seed catalogue: ... states a law ...`                       | A `law` row without a source, or outside the emirates its source covers (`SOURCE_COVERAGE` in `catalogue.ts`) |
