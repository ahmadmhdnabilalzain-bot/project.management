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

| ID | Decision | Why |
| --- | --- | --- |
| PG-1 | The calculation is a pure package, `@pm/schedule`. It has no clock and no database. The API and the web editor call the same code | One result everywhere; testable against hand calculations |
| PG-2 | Time is whole working days. Durations and lags are integers | R2 sites plan in days. Files in hours are converted on import and the report says where a value was rounded |
| PG-3 | Calendars are data: weekdays off, holidays, extra working days. Holidays are copied from the tenant calendar and never computed | UAE holidays follow the moon and are announced late |
| PG-4 | One rule function turns a link into the successor's earliest day. The backward pass and the free float search that same function | The two passes cannot disagree |
| PG-5 | A constraint never breaks the logic. A date that cannot be met gives negative float | A forced date hides a delay |
| PG-6 | The programme is a working tool. The contractual baseline stays the M04 lock with the consultant's response (spec 03 §5.6) | One baseline record, and it exists already |
| PG-7 | No amount is stored by this module. Names pass the money guard. An uploaded file, which may hold costs, is readable only by holders of `schedule:import` | L-062 |
| PG-8 | Export writes the imported file back with only the modelled fields changed | R-22 without modelling every field of two foreign products |

## 3. Calculation

### 3.1 Inputs

- **Project:** start date, data date (optional; status date of the update), must
  finish by (optional), lag calendar (`predecessor`, the Primavera default, or
  `successor`).
- **Calendar:** ISO weekdays off, holidays, extra working days.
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

| The successor's | From an end of day `d` | From a start of day `d` |
| --- | --- | --- |
| start (`FS`, `SS`) | first working day after `d` | first working day on or after `d` |
| finish (`FF`, `SF`) | first working day on or after `d` | last working day before `d` |

A milestone successor is placed by the column of its own kind: a start milestone
by the start row, a finish milestone by the finish row, whatever the link type.

### 3.3 Passes

- **Forward**, in dependency order: the early start is the latest of the project
  start, the data date, the link results and the "no earlier than" constraints.
  A finish result is turned into a start by stepping back the duration.
- **Project finish:** the latest early finish, or the "must finish by" date.
- **Backward:** the late day of a predecessor is the latest of its own working
  days whose rule result does not pass the successor's late day. "No later than"
  constraints lower it.
- **Total float:** working days of the activity's calendar from early to late
  finish. Negative when a date cannot be met.
- **Free float:** how many working days the activity can slip without moving the
  early dates of any successor, or the project finish when it has none.
- **Critical:** total float of 0 or less.

### 3.4 Progress

Retained logic, as Primavera does by default:

- A finished activity keeps its actual dates and has no float.
- A started activity keeps its actual start. Its remaining duration starts no
  earlier than the data date and no earlier than its links allow.
- An activity that has not started starts no earlier than the data date.

An actual date without a data date, an actual finish without a start, and an
actual date after the data date are refused.

### 3.5 Refusals

A cycle (the error names its activities), a link to an unknown activity, an
activity linked to itself, the same pair and type twice, a calendar with no
working day, and a date outside 2000 to 2099. Limits: 20 000 activities,
60 000 links.

## 4. Data model

New module `apps/api/src/modules/programme`. All tables are class WSH.

| Table | Holds |
| --- | --- |
| `programme` | One per project: data date, start, must finish by, lag calendar, owner company, row version |
| `programme_calendar` | Name, weekdays off, holidays, extra working days |
| `programme_activity` | WBS node, code, names, kind, duration, calendar, constraints, actuals, remaining, responsible company, external id, and the last calculated dates and float |
| `programme_link` | Predecessor, successor, type, lag |
| `programme_version` | An immutable saved copy: number, name, data date, the activities and dates as saved. The runtime role may insert and read only |
| `programme_commitment` | Weekly plan: activity, week, company that commits, done or not, reason when not |
| `programme_import` | One upload: format, status, hash, report |

A write changes the rows, calculates and stores the results in one transaction,
guarded by the programme's row version. A refused calculation writes nothing.

## 5. Who may do what

| Party | Reads | Writes |
| --- | --- | --- |
| Main contractor | The whole programme (`schedule:view`) | `schedule:edit`, new, for the planning roles |
| Other contractor with a login | Nothing in PG-API ("not found"). From PG-PLAN: activities of its own company (`A2_OUTSIDE_MAIN`) | From PG-PLAN: its own commitments |
| Consultant, developer | The whole programme | Nothing. Their response stays on the M04 baseline |
| Anyone not on the project | "Not found" | Nothing |

`schedule:edit` is added to spec 01 next to `schedule:import`, and the policy
catalogue is generated from it. Subcontractors have no login (L-061): the main
contractor records their commitments and names them.

PG-API reuses the plan resource of the M04 baseline, so the whole programme is
the main contractor's and the host side's. PG-PLAN adds the own-activities view:
a contractor gets its activities without the names of others, and a link to a
hidden activity is not returned.

## 6. Versions, baseline and look-ahead

- **Save a version** copies the current programme. A comparison shows, per
  activity, the movement of start and finish in working days.
- **Baseline:** the app writes the M04 programme file (`programme.ts` columns:
  WBS code, dates, float, company) from the calculated leaves, and the planner
  loads it through the existing import, review and lock. This module does not
  write `baseline_programme`. A revised baseline after an extension of time
  (R-21) waits for the extension-of-time record of spec 05.
- **Look-ahead:** window of 2, 4 or 6 weeks from the data date (today in Dubai
  without one). It lists activities that overlap the window or should have
  finished. Each shows its constraints: predecessor not finished, and an open
  site blocker on its WBS node (U-54 check 2). Other providers (drawing,
  submittal, permit) join through one `ConstraintProvider` port.
- **Weekly plan:** commitments per activity and week. Percent plan complete is
  done commitments over committed ones (U-54 check 1), per week and per company.

## 7. Files

- **Primavera `.xer`:** tables `PROJECT`, `PROJWBS`, `CALENDAR`, `TASK`,
  `TASKPRED`. **Project `.xml`:** calendars, tasks, predecessor links.
- Level-of-effort and summary activities are not calculated; the report lists
  them. Constraint types the model lacks (as late as possible, mandatory) are
  reported, and a mandatory date becomes a start or finish constraint.
- **Hostile files:** size and row limits, a row with the wrong field count is a
  row error, no `DOCTYPE` in XML (so no entity expansion or external entity),
  no cell value repeated in an error.
- **Unverified:** the file layouts are written from the formats' published
  structure. No file from a real Primavera or Project installation has been
  tried. The planner's first real file must be tried before the feature is sold.

## 8. Slices

Each is its own pull request on `claude/p5-programme-<slug>`.

| Slice | Content | Needs | Done when |
| --- | --- | --- | --- |
| PG-CALC | `@pm/schedule`: §3 | none | Hand-worked networks and property tests pass |
| PG-API | Draft migration, routes for programme, calendars, activities, links, calculate; `schedule:edit` | PG-CALC | A route test per party through a real session |
| PG-FILES | `.xer` and `.xml` import and export (§7) | PG-API | Round trip keeps ids, links, lags, calendars; hostile files refused |
| PG-EDITOR | Web: activity table with bars, links, critical path, English and Arabic, 390 to 1440 px | PG-API | Browser test of the story |
| PG-PLAN | Versions, comparison, baseline file, look-ahead, weekly plan (§6) | PG-API, PG-EDITOR | The two U-54 checks pass as tests |

## 9. Open questions

1. Lags in a file are in hours on a calendar of the other product. Does the
   planner's office use the predecessor's calendar (the default here)?
2. Which real files can the planner give for a trial (§7)?
