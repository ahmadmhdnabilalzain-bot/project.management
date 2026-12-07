# Handover

**Last updated:** 2026-12-07. Most of the reconciliation, ADR-0009, the threat model and API hardening round 1 are merged. Ten worker tasks are running (cap 20, L-029). Leading session: `session_01VEtrwmMHAftPqPrYpHp3np`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product decided:** a UAE construction project-management platform, meant to be the only tool a site needs. It is multi-tenant SaaS for developers, consultants, contractors and subcontractors (L-014 to L-026). The owner's blueprint is in `docs/product/source/`, and the vision, release plan (R1–R5) and upgrades are in `docs/product/`.
- **Phase 0 done** (PR #1). **Phase 1** and **Phase 2** are in progress (see Active work and `docs/ROADMAP.md`).
- **Merged:**
  - specs 01–07 (PRs #4–#10);
  - the monorepo foundation (#12);
  - spec rulings: payroll maker-checker (#16), escrow retention owned by spec 05 (#25);
  - API hardening round 1 (#18);
  - ADR-0009 hosting, Proposed (#15);
  - the threat model and ASVS 5.0.0 map (#19);
  - the glossary with conflicts C-1 to C-33 (#20);
  - the single permission catalogue in spec 01 §3.3 (#22). `make check` now runs `scripts/check_permission_catalogue.py`.

  Main CI is green on all 8 jobs.
- **In review:** ADR-0010 devices, kiosks and QR (#14), web shell (#23), integration map (#24), traceability sync (#17).
- **Running:**
  - ADR-0009 acceptance with leader decisions and residency rules;
  - threat-model rulings and fixes;
  - API hardening round 2;
  - CI security jobs;
  - ADR-0011, the browser session model.
- **Leader decisions taken today** (they are being written into the documents named):
  - Threat model D-01 to D-16 are accepted (`docs/security/threat-model.md` §6):
    - D-03: the web app uses a backend-for-frontend with an HttpOnly session cookie, recorded in ADR-0011.
    - D-04: return 404 for objects the caller may not see.
    - D-05: a party-scope database layer, through an ADR-0005 amendment.
    - D-07: per-tenant data keys wrapped by one KMS key per environment.
    - D-08: KMS, no HSM, for the pilot.
    - D-09: a daily audit anchor to S3 Object Lock.
    - D-15: CI security jobs.
    - D-16: no attachment dedup across tenants, through an ADR-0007 amendment.
    - Std §7 now matches spec 01 §7 on the Level 3 areas (D-01).
  - ADR-0009:
    - one region for the pilot, pending owner question 3b;
    - ECS Fargate;
    - Keycloak on the shared RDS instance, in its own database;
    - Amazon SES in me-central-1;
    - push notifications carry no personal data;
    - web and API on one origin.
  - ADR-0010: in R1, toolbox-talk attendance is recorded by the presenter. Kiosks, the device registry and device ingest ship in R2 with the worker slice. Review fixes are being applied before acceptance:
    - an encrypted (not hashed) HMAC device secret;
    - hash-only QR token storage, with a separate gate-card token class;
    - an RFC 9421 signature profile with a per-device `seq`;
    - key attestation at enrolment.
  - Integration map and glossary:
    - one RFQ engine in spec 05's `boq` module;
    - prefixes `SCT-` (subcontract), `TMT-` (transmittal) and `FAS-` (facility asset);
    - money fields named `<name>_minor` plus `currency`;
    - spec 05 splits into `boq` and `contracts`, and spec 06 into `workforce` and `supply-chain`;
    - G-26 (worker core and ingest) is R2;
    - G-24 (back-charges in R1) goes to the owner's R1 sign-off;
    - event transport will be a future ADR-0012 (transactional outbox with BullMQ consumers).
- **Owner's local session** (L-027) applied the `main` ruleset (`main-protection`) with the four docs checks. It is researching the government progress-report formats. Per L-028, it drives the browser and `gh` itself.

## Background

- **Owner model:** the owner gives business direction only. The leading Claude session makes all technical decisions, delegates to Haiku and Sonnet workers (at most 20 in parallel per L-029, checked about every 5 minutes), and reviews and merges green PRs without asking. Full rules: `CLAUDE.md` and `docs/LEDGER.md`.
- **Key product rules:**
  - R1 serves contractor, consultant and developer approval loops (L-023).
  - Weekly site meetings (L-024) and a live progress report in government formats (L-025) are in R1.
  - Access is role-based (RBAC) plus context-based (ABAC) for all site staff except labourers (L-026).
  - Attachments go on every record (L-016).
  - A Claude helper agent comes later (L-017).
  - The code is proprietary (L-021).
- **Architecture:**
  - ADR-0004: TypeScript modular monolith (NestJS/Fastify, Postgres with RLS, Drizzle, BullMQ/Valkey, S3, Keycloak, React/Vite, Expo).
  - ADR-0005: tenancy, RBAC+ABAC, UAE residency.
  - ADR-0006: regulatory rule packs.
  - ADR-0007: attachments pipeline.
  - ADR-0008: AI boundary.
  - ADR-0009: AWS me-central-1 hosting (Proposed, being accepted).
  - Security baseline and threats: `docs/security/threat-model.md`.
- **CI:** 8 jobs run on every PR (`markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test`, `build`), with no path filters. The ruleset requires the first four. Adding the four code jobs is an open owner action. Run everything locally with `make check`.
- **Environment quirks:**
  - The `one-shot-prompting` plugin's hook blocks any Bash command containing the words "secret" or "credentials" (a regex precedence bug). Write file contents with the Write and Edit tools.
  - The GitHub proxy refuses branch-protection and branch-deletion API calls. The owner's local session does these instead (L-027).
  - Some government sites return 403 or 404 to cloud fetches. The owner's local session has a real browser for them.
  - A worker session can push only to its configured outcome branch. For a follow-up, restart that same branch from `origin/main`; `--force-with-lease` is fine once its PR is merged.
  - Worker containers cannot spawn `turbo`, so workers run the package checks one by one. CI is the authority.
- **Tooling (L-009):**
  - Agent tool (`model: haiku|sonnet`) for in-checkout workers and independent reviewers.
  - `create_session`, `send_message` and `list_sessions children:true` for remote worker sessions.
  - Skills: `platform-skills:github-actions` and `platform-skills:zizmor` for CI; `doc-authoring-skills:write-adr`; `soundcheck:*` and `backend-design:*` for security and backend; `ui-consistency:*` and `web-vitals-auditor:*` for frontend; `claude-api` for the AI phase.
  - Playwright MCP for end-to-end checks.
  - The owner's local Claude session (L-027) can browse official sites and change repo settings. Brief it like a worker, ask for its output as a PR, and give it the exact settings to change.
    - Rule #1 of every brief (L-028): the session drives the browser and `gh` itself and never asks the owner to click or browse.
    - Give it settings changes as `gh api` calls with JSON payload files, because its plugin hook blocks shell commands containing "secret".
  - Review recipe:
    - Specs: a mechanical BP-coverage script plus a template-heading diff, then one Sonnet reviewer agent per spec, which spot-checks 4 regulatory claims against official sources.
    - Code and ADRs: one Sonnet reviewer agent per PR, with mutation checks.

    Blocking findings go back to the worker with `send_message`.

## Assessment

- **Risks:**
  - **Scope.** This is effectively Procore, Aconex, Primavera reporting and a construction ERP in one, so it is a multi-year build. We mitigate by shipping R1 to a pilot first (Phase 6) and holding later releases to the same bar.
  - **The "government standard" progress report (L-025)** has no owner template (L-027). Spec 03 drafted findings: the DLD/RERA technical report, ADREC Decision 24 of 2025, a DMT circular and Sharjah RERD. The owner's local session is verifying them from official sources on branch `claude/p1-gov-progress-research`. Until a format is verified, the report profile shows a "template pending" banner.
  - **Payroll/WPS and VAT/corporate-tax engines** are regulated outputs. They need verified rule packs (ADR-0006) and professional review before go-live (threat model D-13).
  - **AI data residency** (ADR-0008) is unverified. It must be settled before the AI phase.
  - **The auth model changes after the web shell lands** (D-03). The change is contained to `apps/web/src/features/auth` and a new API auth-session module, once ADR-0011 is accepted.
  - **PDPL erasure versus the 10-year audit log** (D-14): the audit log keeps identifiers and hashes only. Counsel must confirm.
  - **Web end-to-end and accessibility checks are not in CI yet.** The Playwright sign-in smoke and the axe check run locally only, until staging exists. Plan route-level code splitting before feature modules arrive: the initial bundle is 171 KB of a 200 KB gzip budget.
- **Open owner actions:**
  1. In the local session, add `lint`, `typecheck`, `test` and `build` to the `main-protection` ruleset's required checks, keeping the existing four (the leader gave the paste-ready block). The leader will later ask for the five CI security checks to be added too.
  2. Optionally, fix the plugin hook regex to `git\s+(add|commit).*(\.env|credentials|secret)`.
  3. Business questions, asked 2026-12-07:
     - a. Will any pilot customer be a government or semi-government entity?
     - b. If the whole AWS UAE region were lost, the pilot could not be recovered inside the UAE. Is that acceptable for the pilot?
     - c. Is the cloud budget acceptable: about 290 USD a month for staging and 1,450–1,500 USD a month for pilot production (ADR-0009 estimates)?
     - d. May labourers report a hazard from a site kiosk?
     - e. Who counts as an "occupant" who may report a defect by scanning a unit QR code?
     - f. May the anonymous drawing-status page show the drawing number, revision and current or superseded status to anyone holding the print?
  4. Soon: sign off the R1 scope after the spec-edit pass. It is the Phase 1 exit criterion.
  5. Before staging: an AWS account in the owner's name with billing, plus one distinct email address per member account (ADR-0009 owner actions).

## Recommendation

1. As each worker in Active work replies with a PR and head SHA, verify it against its brief, then merge on green, pinning the reviewed SHA. Use an independent Sonnet reviewer agent for large PRs.
2. When the CI security PR merges, ask the owner's local session to add its new checks to the ruleset once they have been stable for a few PRs. When #17 merges, add `python3 scripts/sync_traceability.py --check` to the Makefile `governance` target and the CI `governance` job.
3. When #14 and #24 merge, dispatch one spec-edit worker per spec (disjoint files) applying:
   - the glossary conflicts C-1 to C-33, plus the `TRN-` transmittal prefix that collides with the tax registration number (TRN);
   - the integration-map gaps;
   - ADR-0010's Required spec changes;
   - threat model D-04 (amend S01 AC-3), D-10 (spec 01 §8.10) and D-14 (an audit-log rule in spec 01);
   - the catalogue follow-ups: `qr_code:revoke`; `attendance_device` moves from R3 to R2; default holders for `trn:override` and `worker_certificate:revoke`; grants for spec 07's Tax and Treasury officers;
   - the items below.

   Then ask the owner to sign off the R1 scope, record it in the ledger, and plan Phase 3 in detail.
4. After ADR-0009 is accepted: the staging environment and deploy pipeline (owner action 5 first). After #23 merges: pin compose image digests. After ADR-0011 is accepted: the API auth-session module and the `features/auth` swap. Items already collected for step 3:
   - workItem events and approval-engine registration across modules (from INTEGRATION_MAP.md);
   - VISION updated for spec 07's R2 split and spec 06's proposals to pull worker and plant slices into R2 (Q-T1, Q-T2);
   - an ADR-0005 ruling on the joint-venture tenancy model (spec 05 Q-T12), together with the D-05 party-scope amendment;
   - an ADR-0007 amendment for D-16;
   - accounting period locks;
   - the Civil Code replacement question (spec 05 Q-T7, also spec 04).

## Active work

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| Specs, foundation, glossary, permission catalogue, threat model, API hardening round 1, spec rulings | worker sessions | PRs #3–#22, #25 | merged |
| Traceability sync script, Release and Status filled | traceability worker (Haiku) `session_01VEtrwm3nwdJ2oaJpe96ktg` | PR #17 | told to merge main, then mark ready |
| `docs/product/INTEGRATION_MAP.md` + 51 seam gaps | spec 03 worker (Sonnet) `session_01VEtrwmaVf2rkfKUpedjqVJ` | PR #24 | aligning with main and the leader rulings |
| Glossary leader rulings (RFQ, `TMT-`, `SCT-`, `FAS-`) | spec 02 worker (Sonnet) `session_01VEtrwkK2xAxuoeDg4txExz` | `claude/p1-glossary` | briefed |
| ADR-0010 site devices, kiosks & anonymous QR | worker session (Sonnet) `session_01VEtrwnnE8D5hXz8EhfBbBK` | PR #14 | applying 3 blocking review fixes, then Accepted |
| `apps/web` shell (EN/AR RTL, Keycloak OIDC) | worker session (Sonnet) `session_01VEtrwnjYtYpB9ML2z8Jw6e` | PR #23 | fixing open-redirect guard and exact redirect URIs; merging main |
| ADR-0009 accepted: leader decisions, residency rules | worker session (Sonnet) `session_01VEtrwj29vJYUWxvsMwKWH9` | `claude/p2-hosting-adr` | briefed |
| Threat model: rulings column, D-16, review fixes, §1.6 per ADR-0010 | worker session (Sonnet) `session_01VEtrwkLjQQnbTcE4Tus4pP` | `claude/p3-threat-model` | briefed |
| API hardening round 2 (problem codes, no CORS, trust proxy, Dependabot, RLS and redaction gaps) | foundation worker (Sonnet) `session_01VEtrwitjvb1Lx3zykshf5q` | `claude/p2-api-hardening` | briefed |
| CI security jobs (audit, dependency review, CodeQL, SBOM, image scan) and the catalogue step in CI | worker session (Sonnet) `session_01VEtrwjeestrMgp9txJ3J9y` | `claude/p2-ci-security` | briefed |
| ADR-0011 browser session model (backend-for-frontend) | worker session (Sonnet) `session_01VEtrwo4QTdzNQkkJU6bcw2` | `claude/p2-adr-bff` | briefed; waits for #14 (ADR numbers are contiguous) |
| Government progress-report research + repo settings | owner's local session (L-027, L-028) | `claude/p1-gov-progress-research` | ruleset applied; research running |

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (titles start with `P1`, `P2` or `P3`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
