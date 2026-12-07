# Handover

**Last updated:** 2026-12-07 — specs 01–04, 06 and 07 merged; worker cap raised to 20 (L-029); 4 new workers started; spec 05 and the foundation are applying review fixes — leading session (`session_01VEtrwmMHAftPqPrYpHp3np`)

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product decided:** a UAE construction project-management platform, meant to be the only tool a site needs. It is multi-tenant SaaS for developers, consultants, contractors and subcontractors (L-014 to L-026). The owner's blueprint is in `docs/product/source/`, and the vision, release plan (R1–R5) and upgrades are in `docs/product/`.
- **Phase 0 done** (PR #1). **Phase 1** (module specs) and **Phase 2** (monorepo foundation) are in progress (see Active work). The traceability matrix is merged (PR #3).
- **Specs 01, 02, 03, 04, 06 and 07 are merged** (PRs #4, #6, #7, #5, #9, #8). Each passed the mechanical checks and an independent review, and its findings were fixed before merge.
- **Spec 05 (#10) and the foundation (#12)** have been reviewed. Spec 05 has two blocking fixes. The foundation has none, but its cheap follow-ups are being applied before merge. The main one is `FORCE ROW LEVEL SECURITY`, plus a test that fails for any RLS table without it. CI on #12 is green, including the real-Postgres tenant-isolation tests.
- **The cap is now 20 workers (L-029).** Four tasks started early to use it: the web shell (branched from the foundation), the hosting ADR-0009, the threat model, and ADR-0010 for site devices, kiosks and QR access.
- **Owner's local session** (L-027) has the brief plus an addendum: it applies the GitHub settings and researches the government progress-report requirements. Per L-028, it drives the browser and `gh` itself.

## Background

- **Owner model:** the owner gives business direction only. The leading Claude session makes all technical decisions, delegates to Haiku and Sonnet workers (at most 20 in parallel per L-029, checked about every 5 minutes), and reviews and merges green PRs without asking. Full rules: `CLAUDE.md` and `docs/LEDGER.md`.
- **Key product rules:**
  - R1 serves contractor, consultant and developer approval loops (L-023).
  - Weekly site meetings (L-024) and a live progress report in government formats (L-025) are in R1.
  - Access is role-based (RBAC) plus context-based (ABAC) for all site staff except labourers (L-026).
  - Attachments go on every record (L-016).
  - A Claude helper agent comes later (L-017).
  - The code is proprietary (L-021).
- **Architecture:** ADR-0004 (TypeScript modular monolith: NestJS/Fastify, Postgres with RLS, Drizzle, BullMQ/Valkey, S3, Keycloak, React/Vite, Expo), ADR-0005 (tenancy, RBAC+ABAC, UAE residency), ADR-0006 (regulatory rule packs), ADR-0007 (attachments pipeline), ADR-0008 (AI boundary).
- **CI** (required once `main` is protected): `markdown-lint`, `governance`, `secret-scan` (gitleaks), `workflow-lint`. Code jobs are added by the Phase 2 foundation PR. Run locally with `make check`.
- **Environment quirks:**
  - The `one-shot-prompting` plugin's hook blocks any Bash command containing the words "secret" or "credentials" (a regex precedence bug). Write file contents with the Write and Edit tools.
  - The GitHub proxy refuses branch-protection and branch-deletion API calls. The owner's local session does these instead (L-027).
  - Some government sites return 403 or 404 to cloud fetches. The owner's local session has a real browser for them.
- **Tooling (L-009):**
  - Agent tool (`model: haiku|sonnet`) for in-checkout workers.
  - `create_session` and `list_events` for remote worker sessions.
  - Skills: `platform-skills:github-actions` and `platform-skills:zizmor` for CI; `doc-authoring-skills:write-adr`; `soundcheck:*` and `backend-design:*` for security and backend; `ui-consistency:*` and `web-vitals-auditor:*` for frontend; `claude-api` for the AI phase.
  - Playwright MCP for end-to-end checks.
  - The owner's local Claude session (L-027) can browse official sites and change repo settings. Brief it like a worker, ask for its output as a PR, and give it the exact settings to change.
    - Rule #1 of every brief (L-028): the session drives the browser and `gh` itself and never asks the owner to click or browse.
    - Give it settings changes as `gh api` calls with JSON payload files, because its plugin hook blocks shell commands containing "secret".
  - Spec review recipe: a mechanical BP-coverage script plus a template-heading diff, then one Sonnet reviewer agent per spec. Each reviewer spot-checks 4 regulatory claims against official sources. Blocking findings go back to the worker session with `send_message`.

## Assessment

- **Risks:**
  - **Scope.** This is effectively Procore, Aconex, Primavera reporting and a construction ERP in one, so it is a multi-year build. We mitigate by shipping R1 to a pilot first (Phase 6) and holding later releases to the same bar.
  - **The "government standard" progress report (L-025)** has no owner template (L-027). Spec 03 drafted findings: the DLD/RERA technical report, ADREC Decision 24 of 2025, a DMT circular and Sharjah RERD. The owner's local session is verifying them from official sources on branch `claude/p1-gov-progress-research`. Until a format is verified, the report profile shows a "template pending" banner.
  - **Payroll/WPS and VAT/corporate-tax engines** are regulated outputs. They need verified rule packs (ADR-0006) and professional review before go-live.
  - **AI data residency** (ADR-0008) is unverified. It must be settled before the AI phase.
- **Open owner actions:**
  1. Paste the leader's brief, then its addendum, into the owner's local session. It applies the `main` ruleset (required checks `markdown-lint`, `governance`, `secret-scan` and `workflow-lint`; linear history; PR required with 0 approvals; no force push; no bypass), squash-only merges, auto-delete of head branches and the security features, and it deletes merged branches. Confirm afterwards with `gh api repos/ahmadmhdnabilalzain-bot/project.management/rulesets`.
  2. Optionally, fix the plugin hook regex to `git\s+(add|commit).*(\.env|credentials|secret)`.
  3. When the Phase 2 foundation PR merges, add its code jobs (`lint`, `typecheck`, `test`, `build`) to the required checks.

## Recommendation

1. When the spec 05 and foundation workers reply with a new head SHA, check each fix with targeted greps against the fix list sent to them. Merge when CI is green, pinning the reviewed SHA.
2. When the foundation merges, tell the web-shell worker to merge `origin/main`. Then dispatch an API hardening task with the deferred foundation follow-ups: helmet, an explicit CORS allowlist and `trustProxy` (after ADR-0009 is accepted); compose image digests; an `FST_ERR_*` allowlist for 4xx messages; typed test doubles. Staging follows ADR-0009's plan.
3. When spec 05 merges, run the reconciliation pass with parallel workers that own disjoint files, then ask the owner to sign off the R1 scope and plan Phase 3. Items already collected:
   - one permission catalogue in spec 01 §3.3 that absorbs every spec's proposed additions;
   - a consistent entity glossary;
   - workItem events and approval-engine registration across modules;
   - TRACEABILITY release and status columns (a Haiku pass);
   - VISION updated for spec 07's R2 split and spec 06's proposals to pull worker and plant slices into R2 (Q-T1, Q-T2);
   - an ADR-0005 ruling on the joint-venture tenancy model (spec 05 Q-T12);
   - applying ADR-0010's "Required spec changes" table once it is accepted (devices, kiosks, anonymous QR);
   - payroll segregation of duties: spec 06 R-30 requires three different people with no tenant-size exception, which blocks small subcontractors. Relax it to a maker-checker minimum of two people (approver ≠ preparer and ≠ submitter), with three as a tenant option;
   - accounting period locks;
   - the Civil Code replacement question (spec 05 Q-T7, also spec 04).

## Active work

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| Spec 01 platform core | worker session (Sonnet) | PR #4 | merged |
| Spec 02 document control & approvals | worker session (Sonnet) | PR #6 | merged |
| Spec 03 planning, progress & meetings | worker session (Sonnet) | PR #7 | merged |
| Spec 04 quality, HSE & handover | worker session (Sonnet) | PR #5 | merged |
| Spec 05 commercial & contracts | worker session (Sonnet) | PR #10 | applying 2 blocking fixes and 7 follow-ups |
| Spec 06 resources & supply chain | worker session (Sonnet) | PR #9 | merged |
| Spec 07 finance & tax | worker session (Sonnet) | PR #8 | merged |
| Blueprint traceability matrix | worker session (Haiku) | PR #3 | merged |
| Monorepo foundation (Phase 2) | worker session (Sonnet) | PR #12 | applying 7 follow-ups (FORCE RLS first) |
| Government progress-report research + repo settings | owner's local session (L-027, L-028) | `claude/p1-gov-progress-research` | brief and addendum handed to the owner |
| `apps/web` shell (EN/AR RTL, Keycloak OIDC) | worker session (Sonnet) `session_01VEtrwnjYtYpB9ML2z8Jw6e` | `claude/p2-web-shell` (from the foundation branch) | building |
| ADR-0009 hosting (UAE residency) + staging plan | worker session (Sonnet) `session_01VEtrwj29vJYUWxvsMwKWH9` | `claude/p2-hosting-adr` | researching |
| Threat model + ASVS 5.0 control map | worker session (Sonnet) `session_01VEtrwkLjQQnbTcE4Tus4pP` | `claude/p3-threat-model` | writing |
| ADR-0010 site devices, kiosks & anonymous QR | worker session (Sonnet) `session_01VEtrwnnE8D5hXz8EhfBbBK` | `claude/p1-adr-devices-qr` | writing |

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (titles start with `P1`, `P2` or `P3`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
