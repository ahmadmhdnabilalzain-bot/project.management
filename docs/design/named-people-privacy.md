# Keeping named workers from the client and the consultant (L61-PEOPLE)

Binding inputs: L-046, L-055, L-061, RULINGS §2, §3, §6 and §14. Named workers, their
documents and their personal statuses never reach the client or the consultant, also when
their organisation is the host and also when a permission is granted by mistake. They see
counts by trade and company only.

Staff who sign in (`users`) are not covered: parties see the names of the people they work
with.

## 1. Where named people are

| Table                                          | Exists | Class | Holds                             | Rule                                |
| ---------------------------------------------- | ------ | ----- | --------------------------------- | ----------------------------------- |
| `attendance_ingest`                            | yes    | WSH   | worker reference, time, direction | No process reads the person columns |
| `person_data_key`                              | yes    | TEN   | opaque subject id, wrapped key    | Holder only. See §6                 |
| `person_record`, `person_document`             | yes    | PRV   | identity and documents            | Holder only                         |
| `worker`, `project_person`                     | yes    | PRV   | name, roster                      | Holder only                         |
| `pay_line`                                     | yes    | PRV   | a person's pay, sealed            | Holder only                         |
| `attendance_event`                             | yes    | GRT   | presence                          | Grant guard, §3                     |
| `attendance_day`, `_review`                    | no     | GRT   | presence                          | Grant guard, §3                     |
| `person_site_status`, `person_induction_state` | no     | GRT   | status                            | Grant guard, §3                     |

## 2. Row security rests on who holds the record

Policies cannot ask "is the caller a consultant": they read the request settings, never the
participant table (RULINGS §2). Ownership needs no such question. Any company with logins,
a client or a consultant included, may hold its **own** employees: it is their own data.
None of them ever holds another company's people, so a RESTRICTIVE `prv_owner_org` policy
(`owner_org_id = app.party_org_id`) returns them no row of the contractor's or a
subcontractor's workers, whatever permission they were given and whether or not they are
the host. Nobody else reads theirs either, the main contractor included.

A company that is record-only on one project and has logins on another can be put on the
first by nobody in R1: it is not record-only for its worker record, and is record-only for
the assignment. This fails closed, and is accepted.

`owner_org_id` is the organisation that holds the record. The employer is a separate
column. For a record-only subcontractor the holder is the main contractor, so it reads and
writes those people as its own (§14), and nobody else does.

`project_person` is therefore PRV, not WSH (accepted by the leader, 2026-12-22);
`staff-and-company-documents.md` says the same.

## 3. The granted tables

An attendance event is granted to the **holder of the worker** as originator, and to the
company acting for the device as addressee. The acting company is the device owner while it
takes part with a login. For a record-only or removed owner it is the company that enrolled
the device, else the main contractor when exactly one
takes part, else nobody, and the event stores why. Each of the three acts only while `active` or
`suspended`, with a login. No choice is ever made by the order of
IDs. Such a stand-in never brings a second main contractor to the worker of one. A removed
company gets no new grant, so a worker whose holder has left is nobody on the project. The
database refuses the wrong grantee when
the grant is written: a trigger on `record_party_grant` rejects a named-person record type
for a developer or consultant **unless that company holds the worker**. An event of nobody
on the project has no worker, and goes to the company acting for the device; it shows the
reference and the device, never a guess at a person. The trigger runs with the writer's
rights, is not a definer, ignores removed appointments, and refuses what it cannot justify
(SQLSTATE GR018).

The grants of an attendance event are read by their own grantee only (the restrictive policy
`grant_own_attendance` on `record_party_grant`). Other grants show a project's parties who holds
a record; an attendance grant would also show, to a consultant or another contractor, which
company had somebody at a gate and, through the record id, when.

**An event with no holder and no acting company gets no grant at all.** It is kept, because
attendance is evidence for pay, but nobody reads it and it blocks no removal. It is the one
record that may exist without an originator: the condition of its originator trigger says so
(reviewed in the table-class fitness rules), no running role can insert into the table, and the
grant guard refuses any later grant (SQLSTATE GR004, as for a record that is not there). A
future hand-over will have to change the guard. Each one is counted
(`pm.attendance.events.ungranted`, and `withoutGrant` on the ingest log line).

## 4. Counts without rows

`pm_app` never aggregates named rows for another party. Counts are stored in tables with no
person column, keyed by day, employer and trade, and written when the named rows change:
`attendance_headcount` (design 06 §2.6, which gains `trade_code`) for presence, and
`org_status_count` (staff documents) for compliance statuses.

- One employer has one holder, so its cells are counted in the holder's own context.
- The pooled row spans holders. It needs a definer owned by a NOLOGIN role (RULINGS §3),
  designed and registered in the roster slice.

### The counts route

`GET /v1/projects/{projectId}/attendance/headcount`, permission `attendance_headcount:view`.
It reads `attendance_headcount` only, so no request by any party can turn it into a list of
people.

| Field        | Meaning                                                                  |
| ------------ | ------------------------------------------------------------------------ |
| `day`        | The project day counted                                                  |
| `state`      | `current`, or `updating` while a recount is pending; no old figure then  |
| `companies`  | One per published employer: `organisationId`, the three counts, `trades` |
| `trades`     | Per company: `tradeCode` (`null` for other trades) and the three counts  |
| `others`     | The pooled small employers: the three counts, or absent                  |
| `total`      | The sum of `companies` and `others`                                      |
| `incomplete` | `true` when people are left out; their number is never given             |

The three counts are on site now, present today and deployed. A consultant or client gets
_not found_ from every route that returns a person.

### As built for the roster (M11-4b)

Deployed is the only count that exists before attendance does. It is not stored: the definer
function `roster_deployed_headcount()` (owner `pm_roster_definer`) reads the assignments of the
request's tenant and project and applies section 5 before it returns, so a raw call shows no
more than the route. There is no recount to wait for, so the answer has no `state`, and it
takes no day: today only, on the UAE calendar. The presence counts and their stored tables
come with attendance.

## 5. Small counts

The threshold is five deployed people. It is applied when the rows are written, not by the
route, so a raw read shows no more than the route does.

**A line is published only when it holds at least five, and either one holding organisation put
all of it there, or at least five remain after taking away the largest holder's share.** A holder
knows its own part, so with two or more holders and a smaller remainder it could subtract its
own and learn a small count of another. With one holder there is nobody else to learn about.
The answer never says which of the two cases it is, or how many holders there are. A company
has more than one holder when two main contractors hold people of one record-only company.

The rule is the same for every line:

- **A company** that passes it has a line, and its total is exact.
- **A trade** of that company that does not pass goes into _other trades_. That pool takes the
  next smallest trades until it passes too, which is always possible because the company does.
  No person is lost from the total and no hidden cell can be worked out.
- **Companies without a line** fold into _other employers_ (spec 06 AC-56). It has no trades,
  and is shown only if it passes. Record-only companies are held by a main contractor.
- A project total is the sum of the published lines. When people are left out, the screen says
  so without giving the number.
- A second holder joining a pool can make it disappear: the reader may learn that somebody
  joined, never how many.
- Left open: comparing two readings (two days, or before and after a change) can give the
  exact count of a small company, or of a small trade in a company. Two holders comparing notes
  can learn the same about a third. Both are accepted without damping (leader, 22 December):
  each gives a number and never a person.

Worked example:

| Company | Deployed by trade                           | Published                |
| ------- | ------------------------------------------- | ------------------------ |
| A (14)  | masons 7, carpenters 4, steel 2, painters 1 | masons 7, other trades 7 |
| B (12)  | masons 9, steel 2, painters 1               | other trades 12          |
| C (3)   | painters 3                                  | in _other employers_     |
| D (4)   | steel 4                                     | in _other employers_     |
| E (4)   | carpenters 4                                | in _other employers_     |

Here each company holds its own people. The screen shows A 14, B 12, _other employers_ 11 and a
total of 37. In B, the three small trades hold only 3, so the pool takes the masons too. Without
company E, _other employers_ would hold 7 and company C could subtract its 3 to learn that D has
4: it is not shown, the total is 26, and the screen says some people are not counted. Were C and
D record-only and held by one main contractor, _other employers_ would show their 7.

## 6. What this slice enforces now

M10-2a created `attendance_event` and the grant guard of section 3. M10-3a added the presence
counts: `attendance_presence_counts()` applies the rule of section 5 in the database, as of the
last quarter hour. For presence, "one holding organisation" means one that holds people in the
line, present or not: a second holder with nobody present would otherwise tell the first that it
has nobody.

The roster (M11-4a) created `worker` and `project_person` with the policies of §2; the other
tables of §1 marked "no" do not exist yet. M11-4b added the deployed counts and their route (section 4).
M11-2a created `person_record` and `person_document` with the policies of §2.

The attendance table with named workers gives no running process
`SELECT` on a person column; it can insert, and it can compare the stored payload hash.
A restrictive policy there would break replay detection, which has no party bound.

The guard is a fitness rule over the real catalogue (`named-person-rules.ts`):

- every column that names a worker belongs to a registered table, views included;
- an `unreadable` table gives no running role `SELECT` on a person column;
- a `grant-guarded` table is a GRT table no running role writes, with the grant trigger of
  section 3 enabled for its record type;
- an `owner-only` table has the RESTRICTIVE `prv_owner_org` policy with exactly
  `owner_org_id = app.party_org_id`, binding every running role that can read it;
- a column that matches the name pattern and names no worker is exempted by name, with the
  reason.

So a mistaken grant or a new table without the policy fails CI.

Not covered: a definer function that returns names (the definer registry and RULINGS §3
apply).

`person_data_key` is registered too: its subject ids would let any party count people, so
each key row names the holding organisation (`owner_org_id`, `prv_owner_org`).
