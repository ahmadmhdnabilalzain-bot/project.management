# Progress report in a government client's format (M04-8, L-025)

Extends [the live progress report](live-progress-report.md) (§5, §6). Read §6.1 first.

## 1. What is known

No UAE authority publishes a progress-report template
([research](../product/research/government-progress-reporting.md); spec 03 §7.7), and the owner has
none. So no "official format" can be built. What can be built is a report whose layout is **data**,
that holds the fields the official sources name, and that says plainly what is missing and that the
format is not verified.

## 2. A profile

One entry per format, keyed and versioned. The two of §6.1 come first; a client's own format is a
third entry, never a code branch.

| Field | Meaning |
| --- | --- |
| `key`, `version` | Stored on the report, so a later export uses the same layout (AC-19) |
| `verificationStatus` | `template_pending` until a real form is loaded; it drives the banner (R-30) |
| `period` | How often it is due and the day it falls on (table below). A number of days cannot say "monthly" |
| `signers` | Party, role and order. Shown only; signing is M04-7a certification |
| `sections` | Ordered list of sections, each an ordered list of field keys from one fixed union |
| `requiredFields` | Field keys that must have a value before the report can be issued (AC-17) |

`signers` and `frequencyDays` join a profile with the slices that read them (M04-8c and the
reminder of §6.1); M04-8a holds nothing that no code reads. A profile's layout is a flat ordered
list of field keys until a writer needs sections.

Profiles are constants beside the module until they move into a rule pack (ADR-0006). The field
union is a contract type, so a profile cannot name a field the loader does not know.

| Profile | Due | Falls on | Required before issue |
| --- | --- | --- | --- |
| `generic.developer_monthly` | `P1M` | The last day of the month | Project name, report number and period, overall progress, work packages |
| `dxb.dm.periodic_inspection` | `P14D` (circular 11-6-1 of 2021) | Friday of every second week, counted from the first report | The same. Plot number and permit reference join with M04-9a |

A weekly format is `P7D` with its weekday. `period` and `signers` enter the code with the slices that
read them (the reminder of §6.1, M04-8c).

**A required field is never a dead end.** A profile may require only a field the platform has a way to
fill, and a test holds that: a complete snapshot misses nothing required. When one is missing, the
refusal to issue (`REPORT_PROFILE_FIELDS_MISSING`, AC-17) lists every missing field, so the person
knows what to enter or measure, and a new report is then frozen. The report that lacks it stays as it
was sealed.

## 3. Where the values come from

Only from the sealed snapshot, as §6.2 requires for a controlled document. The freeze of M04-7a seals
figures and milestones only, so this slice adds an **`identity` section** to the snapshot: project
name and code, and the names and trade licence numbers of the appointed companies. It is part of the
hash. A report frozen before it has no identity, and its export says so; it is not filled from
today's data.

The platform has no plot number, area, or authority permit or registration reference. Those fields are
listed as missing. A blank or a zero is never printed in their place. Giving the project those fields
is its own slice.

No section holds money (DD-3). A section that was not sealed (daily report, delays, photographs,
inspections) is printed as "not in this report", never as nothing having happened.

M04-8e seals those four. Every party of the project may read a report, so a sealed section holds only
what all of them may see: no subcontractor is named, and labour is counted by trade and not by company.

| Section | Sealed from | Holds |
| --- | --- | --- |
| `daily_report` | Submitted daily reports of the period | Manpower by trade, equipment, weather, days with no report |
| `delays` | Site blockers open in the period | Cause, place, days open, cleared or not |
| `photos` | Photographs on those daily reports that are clean and shared | File reference, hash, date, place |
| `inspections` | Inspection requests of the period | Counts by result, open ones by number |

## 4. Slices

| Slice | What | Waits for |
| --- | --- | --- |
| M04-8a | Profile registry, field union, `identity` section in the freeze, `profileVersion` on the report, missing fields on the report's detail | M04-7a (freeze) |
| M04-8b | XLSX of a frozen report: data set `progress_report` of the exports module (filter `reportId`), right `progress_report:export` | M04-8a, P-DOC2 |
| M04-8c | Bilingual PDF and evidence pack, site sections included | M04-7a certification, ADR-0017 templates |
| M04-8d | A client's own format, once one is supplied | The form |
| M04-8e | The four site sections above, sealed by the freeze | M04-8a; the daily report sections of #494 |
| M04-9a | Plot number, area, permit and registration reference on the project, sealed in `identity`; the Dubai profile then requires the first and third | M04-8a |

Until certification exists, every export carries both "Not certified" and "Format not officially
verified", in English and Arabic.

## 5. Risks

- A profile may look official. The banners are part of the writer, not of the profile, so a profile
  cannot leave them out.
- Company licence numbers are sealed: only people who may read the report see them, by the same route.
