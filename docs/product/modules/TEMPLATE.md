# NN. Module group name

<!-- Copy this file to NN-kebab-name.md. Keep every heading. Write "N/A — reason" if a section does not apply. -->

- **Spec owner:** worker session / model
- **Blueprint coverage:** sections §x, §y of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-NN, U-NN (`docs/product/UPGRADES.md`)
- **Ledger:** L-NNN entries this spec implements
- **Status:** Draft | Reviewed | Approved

## 1. Purpose and outcomes

What this module group achieves for each party (developer, consultant, contractor, subcontractor), as measurable outcomes.

## 2. Scope by release

| Capability | Blueprint ref (BP-x.y.z) / Upgrade | Release (R1–R5) | Notes |
| --- | --- | --- | --- |

Requirement IDs: blueprint item `BP-<section>.<subsection>.<n>` is the n-th top-level bullet in that subsection. Nested bullets add a letter (`BP-2.2.2a`). A section with no subsections uses subsection `0`.

## 3. Users, roles and permissions

Matrix of actions (create, view, edit, submit, review, approve/reject, close, export) by party and role. State which actions are project-scoped and which are organisation-scoped.

## 4. Domain model

Entities with key fields, identifiers and numbering conventions (for example `RFI-<project>-<seq>`), relationships, and which entities take attachments, links and locations. Mark multi-tenant ownership (host organisation).

## 5. Workflows and states

For each workflow: a state diagram (Mermaid `stateDiagram-v2`), transitions with the role allowed to make them, SLA clocks, escalations, notifications, and what each transition writes to the audit log.

## 6. Business rules and validations

Numbered rules (R-1, R-2, …). Each is testable. Include cross-module integrity rules (principle 9 in `VISION.md`).

## 7. UAE regulatory rules

Each rule has: jurisdiction (Federal, DXB, AUH, SHJ, …), rule, parameter values, **official source URL**, date verified, and whether it belongs in a rule pack (ADR-0006). Mark anything you could not verify as **UNVERIFIED**.

## 8. Screens and user journeys

The key journeys per party, step by step, and the screens they need. Note mobile and field needs (offline, camera, QR, gloves, sunlight).

## 9. Reports, dashboards and outputs

Each report: audience, contents, filters, format (PDF/Excel), language (bilingual?), and any official format it must match.

## 10. Integrations

External systems, data exchanged, direction, and file formats (for example XER, MPP, IFC, SIF).

## 11. AI assistance opportunities

Where the future assistant (ADR-0008) helps in this module, and what data the module must keep now to make that possible.

## 12. Acceptance criteria (R1 / next release)

Given/When/Then criteria for the capabilities in the earliest release, specific enough to test.

## 13. Open questions

Business questions for the owner, and technical questions for the leader.
