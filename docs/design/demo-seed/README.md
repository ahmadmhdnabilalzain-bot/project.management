# Demo seed dataset

The synthetic "Larkspur Heights Tower" project that every demo sandbox is cloned from (owner instruction L-041). The design is in [`../demo-persona-entry.md`](../demo-persona-entry.md).

| File | Content |
| --- | --- |
| `01-project.yaml` | Project, weighted work packages, milestones |
| `02-parties.yaml` | Companies and personas (people a visitor can sign in as) |
| `03-documents-submittals-rfis.yaml` | Drawings, specifications, submittals in every state, RFIs |
| `04-operations.yaml` | Meetings, actions, inspections, deliveries, stock, tasks, cross-party blockers |
| `05-money-and-permits.yaml` | Contracts and payments (visibility per L-039), permit register |
| `06-provisional-organisation.yaml` | **Provisional.** Key positions for the organisation chart (62) and worker records (40) |
| `07-provisional-staff-documents.yaml` | **Provisional.** Staff and company documents with expiry spread, and one PRO case |
| `08-provisional-approvals.yaml` | **Provisional.** The Dubai approval trail and two authority inspections |
| `09-provisional-tender-and-variations.yaml` | **Provisional.** The completed tender, two variations with their money kept apart, and a deviation |
| `10-provisional-assistant.yaml` | **Provisional.** Five assistant questions, re-run by the checker |
| `seed.schema.json` | JSON Schema for the merged dataset. Its `party_type` enum must follow `docs/product/PARTIES.md` |
| `deny-list.txt` | Real UAE firms and authorities that must never appear |

## Rules for editing

- Everything is fictional. Emails are on `example.com` only. There are no phone numbers (the schema has no phone field).
- Dates are whole-day offsets from the clone day (`*_day`), so the story stays current.
- Files `06` to `10` are **provisional**: their models are not designed yet, so field names may change. Every top-level key there starts with `provisional_`. When a design lands, rename the fields in the files, the schema and the checker together.
- Document, approval and officer numbers start with `999-`. Never use a realistic identifier: the checker refuses the Emirates ID layout and long digit runs.
- Quote every free-text string. The files use a small YAML subset that `scripts/check_demo_seed.py` reads without PyYAML.
- After any change run `python3 scripts/check_demo_seed.py` and `python3 -m unittest discover -s scripts/tests -p 'test_check_demo_seed.py'`.
