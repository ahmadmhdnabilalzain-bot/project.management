# The programme written in the app: technical design (R2)

- **Owner:** worker session, for the leading session
- **Status:** Draft for leader review
- **Implements:** spec 03 (`docs/product/modules/03-planning-progress-and-meetings.md`) §4.5, §5.6, §10, R-21 to R-23; upgrades U-114 and U-54; ledger L-091
- **Builds on:** [live-progress-report.md](live-progress-report.md) (M04: WBS leaves, weights, baseline lock, planned curves). This design writes no table of M04.

## 1. What it is

A main contractor's planner writes the programme in the app: activities, links,
working calendars and constraints. The app calculates the dates, the float and
the critical path, draws the bars, saves versions to compare against, shows the
next 2, 4 or 6 weeks, and reads and writes Primavera `.xer` and Microsoft
Project `.xml` files.

Not in this design: resources, cost loading, earned value and the financial
S-curve. They need the bill of quantities and the cost side, which are not built.

## 2. Decisions

| ID   | Decision                                                                                                                                                                                                                                                                                   | Why                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| PG-1 | The calculation is a pure package, `@pm/schedule`. It has no clock and no database. The API and the web editor call the same code                                                                                                                                                          | One result everywhere; testable against hand calculations                                                   |
| PG-2 | Time is whole working days. Durations and lags are integers                                                                                                                                                                                                                                | R2 sites plan in days. Files in hours are converted on import and the report says where a value was rounded |
| PG-3 | Calendars are data: weekdays off, holidays, extra working days, hours per day. They are rows of the `calendar` table of spec 01 with kind `schedule`; this module keeps a `calendar_ref` and no calendar table of its own. Holidays are copied from the tenant calendar and never computed | Spec 01 §6.6. UAE holidays follow the moon and are announced late                                           |
| PG-4 | One rule function turns a link into the successor's earliest day. The backward pass and the free float search that same function                                                                                                                                                           | The two passes cannot disagree                                                                              |
| PG-5 | A constraint never breaks the logic. A date that cannot be met gives negative float                                                                                                                                                                                                        | A forced date hides a delay                                                                                 |
| PG-6 | The programme is a working tool. The contractual baseline stays the M04 lock with the consultant's response (spec 03 §5.6)                                                                                                                                                                 | One baseline record, and it exists already                                                                  |
| PG-7 | No amount is stored by this module. All free text passes the money guard (§4). An uploaded file, which may hold costs and resource rates, is read only by a holder of `schedule:import` whose company owns the programme                                                                   | L-062                                                                                                       |
| PG-8 | Only a holder of `schedule:import` of the owning company gets the imported file back, edits written into it (§7.3). Anyone else who may read gets a file built from the modelled fields alone, so no cost or rate is in it                                                                 | R-22 without modelling every field of two foreign products; L-062                                           |

## 3. Calculation

### 3.1 Inputs

- **Project:** start date, data date (optional; status date of the update), must
  finish by (optional), lag calendar (`predecessor`, our default, or
  `successor`).
- **Calendar:** ISO weekdays off, holidays, extra working days. Hours per day
  are only used to convert files (§7.1), never by the calculation.
- **Activity:** kind (`task`, `start_milestone`, `finish_milestone`), duration in
  working days (0 for a milestone), calendar, constraints, actual start, actual
  finish, remaining duration.
- **Link:** predecessor, successor, type `FS`, `SS`, `FF` or `SF`, lag (may be
  negative).

### 3.2 Link rules

A predecessor gives an event: the start of a day, or the end of a day. A start
milestone only has a start of day, a finish milestone only an end of day. `FS`
and `FF` read the predecessor's finish; `SS` and `SF` read its start. The lag
moves the event's day by that many working days of the lag calendar.

| The successor's     | From an end of day `d`            | From a start of day `d`           |
| ------------------- | --------------------------------- | --------------------------------- |
| start (`FS`, `SS`)  | first working day after `d`       | first working day on or after `d` |
| finish (`FF`, `SF`) | first working day on or after `d` | last working day before `d`       |

A milestone successor is placed by the row of its own kind: a start milestone
by the start row, a finish milestone by the finish row, whatever the link type.

Whose working days: the lag is counted on the lag calendar (the predecessor's,
unless the programme says successor). The day the table then picks ("first
working day after") is a working day of the **successor's** calendar.

### 3.3 Passes

- **Forward**, in dependency order: the early start is the latest of the project
  start, the data date, the link results and the "no earlier than" constraints.
  A finish result is turned into a start by stepping back the duration.
- **Project finish** (what is shown) is the latest early finish. It never changes
  with "must finish by".
- **Backward:** every activity's late finish begins at the **end day**: the
  project finish, or "must finish by" when it is set, which replaces the project
  finish in this pass only. So an activity without successors takes the end day.
  Successors and "no later than" constraints then lower it: the late finish is
  the latest of the activity's own working days from which every link rule still
  allows the successor's late day.
- **Late start** is the late finish stepped back by the duration less one, on the
  activity's own calendar (the remaining duration for a started one, whose shown
  late start stays its actual start). A milestone's late start and finish are the
  same day.
- **Total float:** working days of the activity's calendar from early to late
  finish. Negative when a date cannot be met.
- **Free float:** how many working days the activity can slip without moving the
  early dates of any successor, or the project finish when it has none.
- **Critical:** total float of 0 or less.

### 3.4 Progress

Retained logic (our choice; no other product's setting is read):

- A finished activity keeps its actual dates and has no float.
- A started activity keeps its actual start. Its remaining duration starts no
  earlier than the data date and no earlier than its links allow.
- An activity that has not started starts no earlier than the data date.
- A "start no earlier than" or "start no later than" constraint on a started
  activity is no longer read; finish constraints still are.

An actual date without a data date, an actual finish without a start, and an
actual date after the data date are refused.

### 3.5 Refusals

A cycle (the error names its activities), a link to an unknown activity, an
activity linked to itself, the same pair and type twice, a calendar with no
working day, and a date outside 2000 to 2099. Limits: 20 000 activities,
60 000 links, 200 calendars, and 20 000 days for a duration, a remaining
duration or a lag, either way.

### 3.6 Constraints

An activity holds at most **two**: a primary (`constraint_type`,
`constraint_date`) and a secondary (`constraint2_type`, `constraint2_date`), as
an XER does. "Start on", "finish on" and the two mandatory ones each count as
one and stand alone, because they already set both limits. A secondary is
allowed only with these pairs, in either order, one "no earlier" with one "no
later"; every other pair is refused:

| One                    | With                                         |
| ---------------------- | -------------------------------------------- |
| Start no earlier than  | Start no later than, or finish no later than |
| Finish no earlier than | Start no later than, or finish no later than |

Dates that contradict each other are kept and give negative float. The
calculation reads four limits, derived from the two slots. Project XML holds one
constraint: it takes the primary, and the export report names each activity
whose secondary one it could not write.

| Constraint             | Kept as                                          | Primavera `cstr_type` | Project `ConstraintType` |
| ---------------------- | ------------------------------------------------ | --------------------- | ------------------------ |
| Start no earlier than  | that                                             | `CS_MSOA`             | 4                        |
| Start no later than    | that                                             | `CS_MSOB`             | 5                        |
| Finish no earlier than | that                                             | `CS_MEOA`             | 6                        |
| Finish no later than   | that                                             | `CS_MEOB`             | 7                        |
| Start on               | start no earlier **and** no later than the date  | `CS_MSO`              | 2 (must start on)        |
| Finish on              | finish no earlier **and** no later than the date | `CS_MEO`              | 3 (must finish on)       |
| Mandatory start        | as "start on", reported as softened              | `CS_MANDSTART`        | none                     |
| Mandatory finish       | as "finish on", reported as softened             | `CS_MANDFIN`          | none                     |
| As late as possible    | not modelled, reported                           | `CS_ALAP`             | 1                        |

"Start on" holds the early start back to the date; when the logic already pushes
past it, the date is kept as the late date and the float is negative (PG-5). A
mandatory date, and a Project "must" date, would override the logic in the other
product and does not here; the report says so for each one. The file keeps its
own constraint type while the planner does not change it (§7.3).

## 4. Data model

New module `apps/api/src/modules/programme`. All tables are class WSH, except
`programme_import`.

| Table                                                                                                                      | Holds                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `calendar` (spec 01, in `platform/calendar`, not yet built: this design builds its project-scoped rows of kind `schedule`) | Name, weekdays off, holidays, extra working days, hours per day                                                                                                                                |
| `programme`                                                                                                                | One per project: **`owner_org_id`**, data date, start, must finish by, lag calendar, row version                                                                                               |
| `programme_activity`                                                                                                       | WBS node, code, names, kind, duration, `calendar_ref`, the two constraints, actuals, remaining, responsible company, external id, and the last calculated dates and float                      |
| `programme_link`                                                                                                           | Predecessor, successor, type, lag                                                                                                                                                              |
| `programme_version`                                                                                                        | An immutable saved copy: number, the owning company at saving, name, data date, the activities and dates as saved. The runtime role may insert and read only                                   |
| `programme_commitment`                                                                                                     | Weekly plan: activity, week, company that commits, done or not, reason when not                                                                                                                |
| `programme_import`                                                                                                         | Class **PRV**, `owner_org_id` = the uploader's company. One upload: format, status, hash, report. The stored file and the report hold costs and rates, and are served only through this record |

The programme belongs to one company: the main contractor that started it,
kept in `owner_org_id`. Only that company writes it. Another main contractor on
the project gets "not found", as does every other contractor until PG-PLAN.

**Change of owner (PG-API).** Only when the owner is no longer a main contractor
of the project, because it was removed or replaced, the developer
representative (`schedule:assign_owner`) or the host's administrator (the right
to remove a participant) names another main contractor. The programme keeps its
rows, dates and history, its version goes up by one, and the event
`programme.owner_changed` is audited. The former owner's imports stay private to
it (class PRV). PG-PLAN keeps on each published version the company that owned
it when it was saved, and that company keeps reading those versions.

A write changes the rows, calculates and stores the results in one transaction,
guarded by the programme's row version. A refused calculation writes nothing.

**Money guard.** Every text a person types or a file brings passes it: calendar
names, activity codes and names in both languages, version names, and the note
and reason of a commitment. An imported row that fails is a fault of the report,
naming the row and field, never the text.

## 5. Who may do what

| Right                 | Roles that hold it (spec 01 §3.4)                                                                                           | Used for                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `schedule:view`       | Project manager, project director, developer representative, site engineer, planner, resident engineer, lead design manager | Programme, versions, comparison                |
| `schedule:edit` (new) | Project manager, planner, **of the owning company**                                                                         | Writing the programme, saving a version        |
| `schedule:import`     | Project manager, planner, of the owning company                                                                             | Import, the full export, the baseline file     |
| `look_ahead:view`     | Project manager, project director, developer representative, site engineer, planner, resident engineer                      | Look-ahead, weekly plan, percent plan complete |
| `look_ahead:edit`     | Project manager, site engineer, planner                                                                                     | Commitments                                    |

| Party                                                            | Reads                                                                                                                                        | Writes                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| The owning main contractor                                       | The whole programme                                                                                                                          | By the rights above                               |
| Other contractor with a login, a second main contractor included | PG-API to PG-EDITOR: nothing ("not found"). PG-PLAN: **its own company's** activities in the programme, versions, comparisons and look-ahead | PG-PLAN: commitments for its own company          |
| Consultant, developer                                            | The whole programme, versions, look-ahead                                                                                                    | Nothing. Their response stays on the M04 baseline |
| Anyone not on the project                                        | "Not found"                                                                                                                                  | Nothing                                           |

`schedule:edit` is added to spec 01 next to `schedule:import`, and the policy
catalogue is generated from it. PG-PLAN also limits `look_ahead:view` and
`look_ahead:edit` outside the main contractor to the caller's own company.
Subcontractors have no login (L-061): the main contractor records their
commitments and names them.

PG-API reuses the plan resource of the M04 baseline. PG-PLAN adds the
own-company view: a contractor gets its activities without the names of others,
no link to a hidden activity, and no count or total over hidden ones.

**The own-company view is enforced in row security,** not only by a filter in the
application: a restrictive policy on the activities, their links, the saved
versions and the commitments admits to another contractor the rows of its own
company only (the transaction names that company, as for class PRV). A query
that forgets the filter then returns nothing of others. PG-PLAN has a test that
reads the tables directly in that scope.

As built, reading: a row is admitted to its own company, to the owner of the programme and to the
client and consultant parties, so a transaction that names no company reads nothing. Because a
limited reader cannot see another company's predecessors, the writer stores on each activity whether
one still holds it (`held_by_others`); the look-ahead says no more than that.

Writing: activities, links, versions and their activities are added, changed and removed by the
owner only. A commitment is written by its own company, and by those who read the whole; its row
names the company that recorded it. Another contractor answers a commitment the owner recorded for
it and never removes it. The
programme is started only by a main contractor, in its own name, and the calendars of kind
`schedule` are written by the owner only. The programme row is guarded by the trigger
`programme_guard_update`: the owner; or, once the owner is no longer a main contractor, a change of
the owner alone to one that is, by that company, the developer, the PMC or the host. A consultant or
developer party changes no other column of it. It is a trigger
because a restrictive update policy would also hide the row from `SELECT ... FOR SHARE` and
`FOR UPDATE`, which every company takes to read and to commit.

Not held by row security: the programme row itself is read by every company of the project, so its
project finish is hidden by the application only.

## 6. Versions, baseline and look-ahead

- **Save a version** copies the current programme. A comparison shows, per
  activity, the movement of start and finish in working days.
- **Baseline:** the app writes the M04 programme file from the calculated
  programme, and the planner loads it through the existing import, review and
  lock. This module does not write `baseline_programme`. A revised baseline
  after an extension of time (R-21) waits for that record of spec 05.
- **Refused, with the nodes named:** activities above the lowest level, two
  companies on one node, a company no longer on the project, a name a
  spreadsheet would run as a formula; also an empty programme and one over the
  row limit. The file is made by `GET …/programme/baseline.csv`, for a holder of
  `schedule:import` of the owning company.
- **An activity under a removed node** has no row, so the file is refused and
  names it. The text starts with a byte-order mark, for Excel; the import drops
  it.
- **Weights.** `weight_pct` and `effort_hours` are left empty. M04 then drafts a
  new weight set with equal shares in each group; the weights in force stay until
  that draft is approved, so the planner sets them there.
- **Roll-up.** The file has one row per **WBS node**, never per activity: each
  node that holds activities, and its ancestors below the project root. Rows are
  capped at 5 000 by the import, activities at 20 000, so a project whose WBS
  needs more rows is refused with its own code. Activities must sit on WBS
  leaves; those on a node with children are listed and the file is refused.

| Column                                                           | Value                                                                                                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `wbs_code`, `parent_wbs_code`, `name_en`, `name_ar`, `node_type` | The WBS node's own                                                                                                               |
| `planned_start`, `planned_finish`                                | Earliest early start and latest early finish of the node's activities                                                            |
| `total_float_days`                                               | The smallest total float among them                                                                                              |
| `responsible_org`                                                | The one company its activities name, else the node's, else the main contractor. Two companies on one node: refused, nodes listed |
| `trade`, `method`, `uom`, `total_quantity`                       | The node's present progress settings (a quantity method needs unit and total)                                                    |
| `weight_pct`, `effort_hours`                                     | Empty; the planner sets weights in M04                                                                                           |

- **Look-ahead:** window of 2, 4 or 6 weeks from the data date (today in Dubai
  without one). It lists activities that overlap the window or should have
  finished. Each shows its constraints: predecessor not finished, and an open
  site blocker on its WBS node (U-54 check 2). A
  link from a finish (FS, FF) holds until the predecessor finishes, one from a
  start (SS, SF) until it starts. In a contractor's own-company
  view, the progress of another company's predecessor and a blocker the caller
  may not read are left out: it says only that something before it is open.
  Other providers (drawing,
  submittal, permit) join through one `ConstraintProvider` port.
- **Weekly plan:** commitments per activity and week. Percent plan complete is
  done commitments over committed ones (U-54 check 1), per week and per company.
- **Answers:** one may be given or changed until 14 days after the end of its week;
  the row keeps the earlier answer and its reason, and the audit holds the hashes.
- **Names:** whoever reads the plan without keeping it sees the main contractor in
  place of its domestic subcontractors.

## 7. Files

- **Primavera `.xer`:** tables `PROJECT`, `PROJWBS`, `CALENDAR`, `TASK`,
  `TASKPRED`. **Project `.xml`:** calendars, tasks, predecessor links.
- Level-of-effort and summary activities are not calculated; the report lists
  them. Constraints map as in §3.6.
- **Hostile files:** size and row limits, a row with the wrong field count is a
  row error, no `DOCTYPE` in XML (so no entity expansion or external entity),
  no cell value repeated in an error.
- **Unverified:** the file layouts are written from the formats' published
  structure. No file from a real Primavera or Project installation has been
  tried. The planner's first real file must be tried before the feature is sold.

### 7.1 Hours to days

Hours per day come from the file: the calendar's `day_hr_cnt` in an XER, the
project's `MinutesPerDay` in Project XML. When a file states none, 8 is used and
reported. A calendar made in the app holds 8 until the planner changes it.

| Value                                                         | Days                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Hours over hours per day                                      | Rounded to the nearest whole day, half away from zero, for positive and negative lags alike (+4 h of 8 is +1, -4 h is -1, 3 h is 0) |
| A duration or remaining duration above zero and under one day | 1, so that work never turns into a milestone                                                                                        |
| A duration of zero                                            | 0                                                                                                                                   |
| A lag under half a day                                        | 0                                                                                                                                   |

Every value changed this way is in the import report.

### 7.2 Who gets which export

| Caller                                              | File                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `schedule:import`, owning company                   | The imported file with the edits (§7.3); without an import, one built from the model |
| Owning company without `schedule:import`            | Built from the model: no cost, resource, rate or unmodelled field                    |
| Consultant, developer                               | The same built file                                                                  |
| Other contractor, a second main contractor included | "Not found" until PG-PLAN, then the built file of its own activities                 |
| Not on the project                                  | "Not found"                                                                          |

The built file is made from an allow list of modelled fields; it is never the
source with fields removed. Each row of this table is a test through a real
session.

### 7.3 Writing edits into the imported file

The app reads the stored file again with the same reader and compares each
modelled value with the programme's.

- **Unchanged:** the file's text stays as it was: hours that are not whole days,
  the time of day, `CS_MANDSTART` and every unmodelled field. With no edit at
  all, the export is the imported bytes.
- **Changed:** only that field is written, in days times the calendar's hours.
- **Added** activity or link: a new row with a new id after the file's highest,
  modelled fields filled, the others empty.
- **Deleted** activity or link: its row is removed, with the rows of other tables
  that point at a deleted activity (resource assignments, codes, notes, user
  fields).
- **Calculated** dates and float are written only for activities whose result
  differs from the result of the imported file.
- **No imported file:** the whole file is built from the model.
- **Only the latest applied import** is written back: an older file would undo
  what the later one brought.

### 7.4 Importing again

An import replaces the programme. An activity whose code is in the file keeps
its id, its Arabic name and its responsible company, which no file carries; what
points at the activity stays attached. Where the import would remove an activity
of the programme, with such a value or without, or leave out a link of the file,
the report lists every one and nothing changes until the planner accepts it.
Skipped links and activities and the losses are never cut from the report; of
the other notes it lists 200 and counts the rest.
Project XML has no activity code, so its UID is the match, and the name has to be
the same too; an export keeps a numeric code as the UID where it is free.

## 8. Slices

Each is its own pull request on `claude/p5-programme-<slug>`.

| Slice     | Content                                                                                                                                                                            | Needs             | Done when                                                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PG-CALC   | `@pm/schedule`: §3                                                                                                                                                                 | none              | Hand-worked networks and property tests pass                                                                                                             |
| PG-API    | Draft migration (including the spec 01 `calendar` table), routes for programme, calendars, activities, links, calculate, change of owner; `schedule:edit`, `schedule:assign_owner` | PG-CALC           | A route test per party through a real session                                                                                                            |
| PG-FILES  | `.xer` and `.xml` import and export (§7), server only                                                                                                                              | PG-API            | Round trip without edits returns the same bytes; each edit kind and each row of §7.2 has a test; hostile files refused                                   |
| PG-EDITOR | Web: activity table with bars, links, critical path, **the import and export screen**, English and Arabic, 390 to 1440 px                                                          | PG-API, PG-FILES  | Browser test of the story                                                                                                                                |
| PG-PLAN   | Versions (each keeps its owner), **the own-company rows in row security**, comparison, baseline file, look-ahead, weekly plan, **own-company view and commitments** (§5, §6)       | PG-API, PG-EDITOR | The two U-54 checks pass; another contractor sees only its own activities in programme, versions, comparison and look-ahead, and commits only for itself |

A slice counts as built only as playbook §11 says (L-107): tested, walked in the
running app as every party, reviewed, merged green and still right on `main`.

## 9. Open questions

1. Lags in a file are in hours on a calendar of the other product. Which lag
   calendar does the planner's office use? The default here is the
   predecessor's.
2. Which real files can the planner give for a trial (§7)?
