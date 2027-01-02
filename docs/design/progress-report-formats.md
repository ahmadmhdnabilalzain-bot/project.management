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
| `frequencyDays` | 14 for `dxb.dm.periodic_inspection` (circular 11-6-1 of 2021) |
| `signers` | Party, role and order. Shown only; signing is M04-7a certification |
| `sections` | Ordered list of sections, each an ordered list of field keys from one fixed union |
| `requiredFields` | Field keys that must have a value before the report can be issued (AC-17) |

`signers` and `frequencyDays` join a profile with the slices that read them (M04-8c and the
reminder of §6.1); M04-8a holds nothing that no code reads. A profile's layout is a flat ordered
list of field keys until a writer needs sections.

Profiles are constants beside the module until they move into a rule pack (ADR-0006). The field
union is a contract type, so a profile cannot name a field the loader does not know.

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

## 4. Slices

| Slice | What | Waits for |
| --- | --- | --- |
| M04-8a | Profile registry, field union, `identity` section in the freeze, `profileVersion` on the report, missing fields on the report's detail | M04-7a (freeze) |
| M04-8b | XLSX of a frozen report: data set `progress_report` of the exports module (filter `reportId`), right `progress_report:export` | M04-8a, P-DOC2 |
| M04-8c | Bilingual PDF and evidence pack | M04-7a certification, ADR-0017 templates |
| M04-8d | A client's own format, once one is supplied | The form |

Until certification exists, every export carries both "Not certified" and "Format not officially
verified", in English and Arabic.

## 5. Risks

- A profile may look official. The banners are part of the writer, not of the profile, so a profile
  cannot leave them out.
- Company licence numbers are sealed: only people who may read the report see them, by the same route.
