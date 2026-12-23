# Demo seed dataset

The synthetic "Larkspur Heights Tower" project that every demo sandbox is cloned from (owner instruction L-041). The design is in [`../demo-persona-entry.md`](../demo-persona-entry.md).

| File | Content |
| --- | --- |
| `01-project.yaml` | Project and its opening stage, weighted work packages, milestones |
| `02-parties.yaml` | Companies and personas (people a visitor can sign in as) |
| `03-documents-submittals-rfis.yaml` | Drawings, specifications, submittals in every state, RFIs |
| `04-operations.yaml` | Meetings, actions, inspections, deliveries, stock, tasks, cross-party blockers |
| `05-money-and-permits.yaml` | Contracts and payments (visibility per L-039), permit register |
| `06-provisional-organisation.yaml` | **Provisional.** Key positions for the organisation chart (63) and worker records (40) |
| `07-provisional-staff-documents.yaml` | **Provisional.** Staff and company documents with expiry spread, and one PRO case |
| `08-provisional-approvals.yaml` | **Provisional.** The Dubai approval trail and two authority inspections |
| `09-provisional-tender-and-variations.yaml` | **Provisional.** The completed tender, two variations with their money kept apart, and two deviations |
| `10-provisional-assistant.yaml` | **Provisional.** Five assistant questions, re-run by the checker |
| `11-provisional-attendance.yaml` | **Provisional.** Attendance devices, the scripted workday and the simulator's fixed random seed (Item 36) |
| `12-provisional-responsibility.yaml` | **Provisional.** Who holds each work package (U-39) |
| `13-provisional-emergency.yaml` | **Provisional.** The five emergency call lists (U-86) |
| `15-provisional-material-samples.yaml` | **Provisional.** Approved samples with placeholder photos, two samples in review and one site check (U-100). Slot 14 is reserved for the MEP-package tender of `tender.md` |
| `16-provisional-programme.yaml` | **Provisional.** The baseline programme: 139 activities by floor and trade with logic links, and the late-activity flags (U-52) |
| `17-provisional-authority-set.yaml` | **Provisional.** Authority-stamped drawing sets and a shop drawing that cites one (U-67) |
| `18-provisional-handover.yaml` | **Provisional.** The 40 closeout package items, the meter inputs and the readiness figure (U-68) |
| `19-provisional-decisions.yaml` | **Provisional.** Twelve client decisions and the owner Monday brief inputs (U-73, U-70) |
| `20-provisional-ai-hints.yaml` | **Provisional.** Planted-defect sheets and the hints they produce |
| `21-provisional-chat.yaml` | **Provisional.** A record thread, a channel and the demo-only reach rule (U-42) |
| `22-provisional-quality.yaml` | **Provisional.** Twelve NCRs in every cost state and their cost rows (G-24), and the quality register of the showcase: inspections with checklists, the story of each NCR, concrete cube results and snags on a floor plan |
| `24-provisional-document-exchange.yaml` | **Provisional.** Company and review stamps and the transmittals of the CCTV submittal and drawings (U-43, U-47) |
| `25-provisional-pre-submission.yaml` | **Provisional.** The specification section index, one specification submittal, the check settings and a draft the checks block (U-48a, U-49a) |
| `26-provisional-site-weather.yaml` | **Provisional.** Site reporting times and a winter month of invented weather, with one day of strong wind and one of rain (slice M06-1a) |
| `27-provisional-calendar.yaml` | **Provisional.** The coordination meeting and the main contractor's open subcontract tender behind the combined calendar (U-44). Slot 26 is left for the site weather records |
| `28-provisional-safety.yaml` | **Provisional.** Permits to work, toolbox talks, observations, incidents, the lost-time record and the summer midday break (designs `04-hse-core.md`, `04-hse-incidents.md`) |
| `29-provisional-daily-reports.yaml` | **Provisional.** The daily site report of today and of the thirty working days before it, and the plant register with inspection certificates. Slot 28 is left for the quality and safety records |
| `30-provisional-letters.yaml` | **Provisional.** Minutes of the past meetings, the course of their actions, letters and notices, commissioning tests by system and the answers passed on to subcontractors |
| `31-provisional-systems.yaml` | **Provisional.** What the design specified for 32 building systems, their vendor lists, what the contractor offered, the course of each review, and the design and tender stages. Makers are invented |
| `32-provisional-showcase-people.yaml` | **Provisional.** What the showcase screens show about 180 labourers and the staff: trades, camps, documents, 30 days of attendance, trainings, PRO requests. Written by `scripts/generate_showcase_people.py` |
| `seed.schema.json` | JSON Schema for the merged dataset. Its `party_type` enum must follow `docs/product/PARTIES.md` |
| `deny-list.txt` | Real UAE firms and authorities that must never appear |

## Story records and the showcase register

A drawing or submittal of file 03 marked `register_only: true` is not part of the story: the
module seeds skip it, and the loader of the showcase puts it in through the API. It carries what
that loader needs: `title_ar`, `sheet` (the file name in `apps/api/demo-files/drawings`, without
`.pdf`; `null` for a superseded revision, which has no file), `drawing_type` on a drawing, and on
a submittal `discipline`, `answered_day`, `review_comment` and `superseded_revisions`.

## Rules for editing

- Everything is fictional. Emails are on `example.com` only. Phone numbers exist only in the emergency file: the three UAE public numbers, and fictional `+971 00 000 NNNN` numbers that cannot ring anyone (checker rule `PROV-EMERGENCY`).
- Dates are whole-day offsets from the clone day (`*_day`), so the story stays current.
- A text that a person reads never says "day -6". It writes the placeholder `{date:-6}`, and the seed runner replaces it with the date that many days from the clone day. No other placeholder exists (checker rule `DAY-TEXT`).
- One project code, `LH`, in every record number (checker rule `RECORD-CODE`).
- A story step that decides something names its record (`record: 'collection:id'`), and the record must still wait for that decision (checker rule `STORY-RECORD`).
- Files `06` to `13`, `15` to `22`, `24`, `25` and `27` to `32` are **provisional**: their models are not designed yet, so field names may change. Every top-level key there starts with `provisional_`. When a design lands, rename the fields in the files, the schema and the checker together.
- Document, approval and officer numbers start with `999-`. Never use a realistic identifier: the checker refuses the Emirates ID layout and long digit runs.
- Quote every free-text string. The files use a small YAML subset that `scripts/check_demo_seed.py` reads without PyYAML.
- After any change run `python3 scripts/check_demo_seed.py` and `python3 -m unittest discover -s scripts/tests -p 'test_check_demo_seed.py'`.

## What a passing check does not prove

`23-demo-stories.yaml` names who takes each step of a demo story and with which permission. The checker confirms that the persona's role grants that permission in spec 01. It does **not** model attribute conditions (A1 to A8) or record scope, so a pass is not proof that the persona can act on that particular record. The end-to-end test of each story proves that.
