# Staff and company documents

Design: [`docs/design/staff-and-company-documents.md`](../../../../../docs/design/staff-and-company-documents.md).
Research behind the seed: [`uae-staff-and-company-documents.md`](../../../../../docs/product/research/uae-staff-and-company-documents.md).

## What is here (slices M11-1a, M11-1b and M11-2a)

| File                                 | Holds                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `seed/document-types.v1.json`        | The 49 document types: 12 person, 24 certificates, 13 company              |
| `seed/staff-roles.v1.json`           | 26 staff roles covering the research's 22 positions, plus project director |
| `seed/document-requirements.v1.json` | The baseline and the documents each role adds                              |
| `catalogue.ts`                       | Validates the three files when the module loads                            |
| `seed-catalogue.ts`                  | `seedStaffDocumentCatalogue(tx, tenantId)`, the first fill of a tenant     |
| `staff-documents.schema.ts`          | `document_type`, `staff_role`, `document_requirement` (class TEN)          |

## Routes of a company's own papers (M11-2a)

Under `/api/v1/organisations/{organisationId}`: `people`, `people/{personId}/documents` and
`company-documents`, each with list, create, read and change, and for documents `submit`, `archive`
and `renewals`. All are company routes for `hr_officer` and `timekeeper_hr`; any other company in
the path is 404. Commands need `Idempotency-Key`, and `If-Match` where a version exists.

A document route is opened by `worker:view`; the service then decides on the record
(`document-access.ts`): competency certificates need `person_certificate:*`, everything else
`person_document:*`, and a health document `person_document:view_health` as well. Every answer
carries the number's mask only. The idempotency fingerprint covers the mask, not the number.

For the screens, `company-watch.*` adds `expiry-watch` and `held-companies`, and `paper-counts.ts`
puts each person's counts on the people routes. `viewable-types.ts` narrows every list and count to
the types the reader may open.

There is no route yet to reveal a number, to attach a scan, to offboard or to delete a draft.

## People and their documents

`person.schema.ts` holds `person_record` and `person_document` (class PRV, no project line). No name
is stored in either. The database makes a record with every new worker, on every path; job, emirate
profile and regime stay null until the holder enters them with `PATCH`. A person has one current
document of a type, except certificates and training records. A worker's record takes its holder and employer from `worker`; a user's record
is made by the company the user belongs to. `person-document-number.ts` seals a document number
under the person's data key and makes the mask; nothing else writes those two columns. The life
cycle is that of company documents, a removed draft loses its number, and an offboarded person takes
no document. The constraints are named `person_record_*` and `person_document_*`.

No demo people documents yet.

## Company documents

`company-document.schema.ts` holds `company_document` (class PRV, no project line) and
`demo-seed.ts` puts in the demo documents as the application role. `owner_org_id` holds the row and
is the only company that reads it; `company_org_id` is whose document it is. They differ only for a
record-only company, held by the main contractor.

The database keeps the life cycle: draft, submitted, then superseded (when a renewal is submitted)
or archived. A draft can be removed. A submitted row changes only in its issuer. A refusal names a
constraint:

| Constraint                         | Meaning                                                      |
| ---------------------------------- | ------------------------------------------------------------ |
| `company_document_holder_rule`     | This company does not hold that company's documents          |
| `company_document_type`            | Not a company type, switched off, or a different date source |
| `company_document_state`           | A move or a change the life cycle does not allow             |
| `company_document_not_current`     | The document to renew is not submitted                       |
| `company_document_one_renewal`     | A renewal of that document is already open                   |
| `company_document_expiry_required` | The type has an expiry date and none was entered             |
| `company_document_project`         | The company is not on the named project                      |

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

## Expiry warnings

`expiry/` holds them (design section 5). The job `staff-documents.expiry-warnings` looks at each
company in that company's own scope, writes one `expiry_notice` for each step a current document
has newly reached, and one `compliance.expiry_alert_due.v1` event with it. `alert-step.ts` is the
rule: the type's days (or the tenant's) before the date, the date itself, then weekly. The people
told are the holder's `hr_officer` and `timekeeper_hr`, each only if they may view the document.
A title never says whose paper it is, and a health paper is not named. It is a note: nothing is
blocked.

To find out why nobody was warned: the run's log line (`companies`, `warnings`, `failed`), then
`EXPIRY_WARNING_FAILED` with the company, then the company's `expiry_notice` rows. A company with
no one in those two roles is warned of nothing.

## PRO cases

A company's head-office PRO files renewals by hand; nothing is sent to an authority (design
section 6). Code in `pro/`.

- The case is the PRO's only permission on a document. It covers the papers the case names while
  it is live, for the PRO it is assigned to, or any PRO while nobody has it.
- The PRO reads the files of those papers (each opening counts as a reveal) and uploads the
  renewed one as a draft with its scan. HR or the timekeeper submits it; only then can the case be
  completed. Health papers are never shared.
- A renewal case is completed only when each paper it names has a submitted renewal. HR or the
  timekeeper may take a paper off a live case, with a reason (`POST .../items/{itemId}/removal`):
  the item is marked, not deleted, and the PRO's reach of it ends. The last paper stays; such a
  case is cancelled instead.
- HR or the timekeeper hands a case to another PRO or back to the pool, also when the first has
  left, and cancels it.
- Notices (`compliance.pro_case_changed.v1`): assigned, blocked, completed, renewal waiting. Nobody
  is told of their own change, or of a case they cannot see.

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
