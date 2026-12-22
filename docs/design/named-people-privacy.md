# Keeping named workers from the client and the consultant (L61-PEOPLE)

Binding inputs: L-046, L-055, L-061, RULINGS §2, §3, §6 and §14. Named workers, their
documents and their personal statuses never reach the client or the consultant, also when
their organisation is the host and also when a permission is granted by mistake. They see
counts by trade and company only.

Staff who sign in (`users`) are not covered: parties see the names of the people they work
with.

## 1. Where named people are

| Table                                          | Exists | Class                 | Holds                             | Rule                                |
| ---------------------------------------------- | ------ | --------------------- | --------------------------------- | ----------------------------------- |
| `attendance_ingest`                            | yes    | WSH                   | worker reference, time, direction | No process reads the person columns |
| `person_data_key`                              | yes    | TEN                   | opaque subject id, wrapped key    | No name or status. See §6           |
| `person_record`, `person_document`             | no     | PRV                   | identity and documents            | Holder only                         |
| `project_person`                               | no     | PRV                   | roster                            | Holder only                         |
| `attendance_event`, `_day`, `_review`          | no     | GRT                   | presence                          | Grant guard, §3                     |
| `person_site_status`, `person_induction_state` | no     | GRT                   | status                            | Grant guard, §3                     |

## 2. Row security rests on who holds the record

Policies cannot ask "is the caller a consultant": they read the request settings, never the
participant table (RULINGS §2). Ownership needs no such question. A client or a consultant
never holds a worker's record, so a RESTRICTIVE `prv_owner_org` policy
(`owner_org_id = app.party_org_id`) returns them no row, whatever permission they were
given and whether or not they are the host.

`owner_org_id` is the organisation that holds the record. The employer is a separate
column. For a record-only subcontractor the holder is the main contractor, so it reads and
writes those people as its own (§14), and nobody else does.

`project_person` is therefore PRV, not WSH (accepted by the leader, 2026-12-22);
`staff-and-company-documents.md` says the same.

## 3. The granted tables

Attendance events keep two grantees (the device owner and the employer). The database
must refuse the wrong grantee when the grant is written: a trigger on
`record_party_grant` rejects a named-person record type for a grantee whose participant
class is developer or consultant. It runs with the writer's rights and is not a definer.
The grant writer exists (#158); the trigger lands with the first named record type
(M10-2a). Until then there is no such record type.

## 4. Counts without rows

`pm_app` never aggregates named rows for another party. Counts are stored in tables with no
person column (`attendance_headcount`, `org_status_count`), keyed by day, employer and
trade, and written when the named rows change.

- One employer has one holder, so its cells are counted in the holder's own context.
- The pooled row spans holders. It needs a definer owned by a NOLOGIN role (RULINGS §3),
  designed and registered in the roster slice.

## 5. Small counts

- A company-and-trade cell of fewer than five people is not published. It folds into
  "other trades" of that company, shown only if it has at least five.
- Companies with fewer than five people fold into "other employers", shown only if it has
  at least five.
- A published total is the sum of the published rows, never the true total. Subtracting
  therefore cannot recover a hidden cell.
- Left open: comparing two days can show that one person arrived in a published cell. It
  names nobody.

## 6. What this slice enforces now

No migration. The one existing table with named workers already gives no running process
`SELECT` on a person column; it can insert, and it can compare the stored payload hash.
A restrictive policy there would break replay detection, which has no party bound.

The guard is a fitness rule over the real catalogue (`named-person-rules.ts`):

- every column that names a worker belongs to a registered table, views included;
- an `unreadable` table gives no running role `SELECT` on a person column;
- an `owner-only` table has `owner_org_id` and the RESTRICTIVE `prv_owner_org` policy.

So a mistaken grant or a new table without the policy fails CI.

Not covered: a definer function that returns names (the definer registry and RULINGS §3
apply), and `person_data_key`, whose subject ids let any party of the installation count
people without naming them. Giving it a holder belongs to the key store's next change.
