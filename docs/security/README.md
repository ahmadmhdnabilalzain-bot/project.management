# Security documentation

This folder holds the platform's security design baseline. It exists so that controls are designed in before code is written, and so that a fresh session or a reviewer can see what is protected, from whom, and how we will prove it.

## Index

| Document | What it is | Status |
| --- | --- | --- |
| [`threat-model.md`](threat-model.md) | System model and data-flow diagram, ranked assets, STRIDE threats per trust boundary (T-01 to T-51), the OWASP ASVS 5.0.0 chapter map, the security test plan (ST-01 to ST-32) and numbered open decisions (D-01 to D-16) with the leader's rulings | v0.1. Rulings of 2026-12-07 recorded, site-device section aligned with the ADR-0010 draft (re-check when it is accepted) |
| [`government-compliance.md`](government-compliance.md) | What UAE government and semi-government clients (for example RTA, DEWA) will require of the product and its hosting (GOV-01 to GOV-25), with sources, gaps against the current design and a list for the owner's local session to verify | v0.1. Mostly UNVERIFIED supplier-level detail: official sites blocked fetches |
| [`government-readiness.md`](government-readiness.md) | For each of GOV-01 to GOV-25: what the product does, which test shows it and what is missing | 1 January 2027 |

Related documents elsewhere:

- `docs/ENGINEERING_STANDARDS.md` §7 is the security rulebook for every change. It asks for a threat model before any feature that touches authentication, payments or multi-tenancy.
- `docs/decisions/0005-multi-tenancy-access-control-and-data-residency.md` is the tenancy and access decision this model tests.
- `docs/product/modules/01-platform-core.md` §3 (access model), §7 row 10 (the ASVS decision) and the business rules R-11 to R-36 are the specified controls.
- `SECURITY.md` explains how to report a vulnerability privately.

## Security baseline

OWASP ASVS 5.0.0 Level 2 for the whole platform, plus Level 3 for authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity. The decision was made by the leader and is recorded in spec 01. Section 4 of the threat model maps it to the 17 ASVS chapters.

Cite ASVS requirements in the form `v5.0.0-<chapter>.<section>.<requirement>` (for example `v5.0.0-8.4.1`), as the OWASP project recommends. ASVS 5.0.0 renumbered the chapters of 4.0.3, so a bare number is ambiguous.

## Who keeps the model current, and when

The leading session (tech lead) owns this folder. Workers propose changes in their pull request and never edit it unless the brief says so.

| Trigger | Who | What to update |
| --- | --- | --- |
| A new or changed ADR on tenancy, identity, storage, queues, devices, AI or hosting (including ADR-0010 on site devices) | The author of the ADR proposes the change in the same PR. The leader merges it into the model | Components, trust boundaries, assumptions (§1.6), affected threat rows and decisions |
| A new module spec, or a spec change that adds a permission, a sensitive field class, an export, a device, an integration or a financial approval | The spec author lists the effect in the PR description. The leader updates the model | New threat rows, the test plan, the ASVS notes |
| A security-relevant code change in Phases 3 to 11: policy service, tenant context, RLS migrations, auth, document pipeline, audit, signatures, jobs, exports | The worker names the threat rows touched in the PR description. The reviewer checks that the required controls and tests exist | Row status, residual risk, test links |
| A threat row's required controls are built and their test passes | The worker who built it | Mark it as implemented in the PR (see "Status tracking" below), with the test name |
| A security incident, a penetration-test finding, a vulnerability disclosure or a dependency advisory that exposes a gap | The leader | Add or re-rate the row, add a regression test (Std §5), record the lesson |
| Phase end (every phase) | The leader, as part of the `docs/HANDOVER.md` update | Re-read the top five risks, the open decisions and the foundation gap list. Remove what is done |
| Before the Phase 6 penetration test and before the first production tenant | The leader | Full review: re-rate every row, confirm the ASVS map, hand section 5.3 to the tester |

Review at least once per release (R1 to R5) even if nothing above triggered it.

## Status tracking

The threat model records the design. Delivery of each control is tracked where the work happens, not here:

- Each row's "Required controls" are broken into tasks in the phase plan (`docs/ROADMAP.md`), and each task cites its row ID (for example, "T-13: extend the RLS fitness test").
- Each pull request that builds a control says which `T-` rows and `ST-` tests it covers, and pastes the passing test output as verification evidence.
- When all controls for a row are in place and their tests are in CI, the leader changes the row's residual risk to its final value in the next review.

## Editing rules

- Keep IDs stable. Never renumber a threat (`T-`), test (`ST-`) or decision (`D-`) once another document cites it. Retire a row by marking it superseded. Add a new row at the end of its section with the next free number, even if that makes the numbers run out of order within a section (T-43 and T-44 do).
- Every threat row keeps all six parts: likelihood, impact, existing mitigations with citations, required controls naming where each lives, and residual risk. Every asset keeps at least one row.
- Cite the real file, ADR, spec section or ASVS requirement. Mark anything you could not verify as `UNVERIFIED`.
- No secrets, tokens, real personal data or real customer names, because this repository is public (L-008). Describe a weakness and its fix. Do not add a working exploit.
- Run `npx --yes markdownlint-cli2@0.24.2 docs/security/*.md` and `make check` before pushing. Check any changed Mermaid diagram renders. Every new ASVS requirement ID must exist in the v5.0.0 release CSV (see the verification note in `threat-model.md` §4.1), and the asset table's threat-row column is regenerated from the asset tags in §3, not edited by hand.
