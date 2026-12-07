# Handover

**Last updated:** 2026-12-07 — all seven specs and the monorepo foundation merged; reconciliation and Phase 2 wave 2 running with 12 workers (cap 20, L-029) — leading session (`session_01VEtrwmMHAftPqPrYpHp3np`)

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product decided:** a UAE construction project-management platform, meant to be the only tool a site needs. It is multi-tenant SaaS for developers, consultants, contractors and subcontractors (L-014 to L-026). The owner's blueprint is in `docs/product/source/`, and the vision, release plan (R1–R5) and upgrades are in `docs/product/`.
- **Phase 0 done** (PR #1). **Phase 1** and **Phase 2** are in progress (see Active work and `docs/ROADMAP.md`).
- **All seven module specs are merged** (PRs #4–#10). Each passed the mechanical checks (BP coverage, template headings) and an independent reviewer, and its findings were fixed before merge.
- **The monorepo foundation is merged** (PR #12): NestJS API, Drizzle with `FORCE ROW LEVEL SECURITY`, and an RLS fitness test that fails any table without it. Main CI is green on all 8 jobs (`markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test`, `build`).
- **Reconciliation is running** in parallel with disjoint file ownership:
  - the permission catalogue, CI-enforced;
  - the traceability sync script;
  - the glossary;
  - the integration map;
  - ADR-0010;
  - two small spec rulings.
- **Phase 2 wave 2 is running:** the web shell, the hosting ADR-0009 with its staging plan, and API hardening round 1. The threat model has started early.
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
  3. The foundation is merged: the local session adds `lint`, `typecheck`, `test` and `build` to the ruleset's required checks, keeping the existing four, for 8 in total. The leader handed the owner a paste-ready block. All 8 jobs run on every PR (no path filters), so docs-only PRs are not blocked.
  4. Soon: sign off the R1 scope, once reconciliation lands. It is the Phase 1 exit criterion.

## Recommendation

1. As each worker in Active work replies with a PR and head SHA, verify it against its brief (targeted greps, diffs, CI), then merge on green, pinning the reviewed SHA. Reviewer agents run in parallel for large PRs.
2. After the permission-catalogue PR and the traceability PR merge, wire `scripts/check_permission_catalogue.py` and `scripts/sync_traceability.py --check` into `make check` and the CI `governance` job, in a leader PR.
3. After the glossary, integration map and ADR-0010 merge, dispatch one spec-edit pass per spec (disjoint files) that applies their conflict and gap tables, plus the items below. Then ask the owner to sign off the R1 scope, record it in the ledger, and plan Phase 3 in detail.
4. After ADR-0009 is accepted: CORS allowlist, `trustProxy`, the staging environment and the deploy pipeline. After the web shell merges: compose image digests. Items already collected for step 3:
   - workItem events and approval-engine registration across modules (from INTEGRATION_MAP.md);
   - VISION updated for spec 07's R2 split and spec 06's proposals to pull worker and plant slices into R2 (Q-T1, Q-T2);
   - an ADR-0005 ruling on the joint-venture tenancy model (spec 05 Q-T12);
   - applying ADR-0010's "Required spec changes" table once it is accepted (devices, kiosks, anonymous QR);
   - accounting period locks;
   - the Civil Code replacement question (spec 05 Q-T7, also spec 04).

## Active work

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| Specs 01–07 | worker sessions (Sonnet) | PRs #4–#10 | merged |
| Blueprint traceability matrix | worker session (Haiku) | PR #3 | merged |
| Monorepo foundation (Phase 2) | worker session (Sonnet) | PR #12 | merged |
| Permission catalogue in spec 01 §3.3 + `scripts/check_permission_catalogue.py` | spec 01 worker (Sonnet) `session_01VEtrwkskhpiFXBKig7MaZJ` | `claude/p1-permission-catalogue` | briefed |
| Traceability sync script, Release and Status filled | traceability worker (Haiku) `session_01VEtrwm3nwdJ2oaJpe96ktg` | `claude/p1-traceability-sync` | briefed |
| `docs/product/GLOSSARY.md` + conflicts table | spec 02 worker (Sonnet) `session_01VEtrwkK2xAxuoeDg4txExz` | `claude/p1-glossary` | briefed |
| `docs/product/INTEGRATION_MAP.md` + seam gaps | spec 03 worker (Sonnet) `session_01VEtrwmaVf2rkfKUpedjqVJ` | `claude/p1-integration-map` | briefed |
| Spec 05: escrow retention owned by 05 (`escrow.retention_pct`) | spec 05 worker (Sonnet) `session_01VEtrwk2pdM7rnX5zNM5ADj` | `claude/p1-spec-05-escrow-retention` | briefed |
| Spec 06: payroll segregation of duties relaxed to a two-person minimum | spec 06 worker (Sonnet) `session_01VEtrwmaKVHHV8GifFnu1tJ` | `claude/p1-spec-06-payroll-sod` | briefed |
| ADR-0010 site devices, kiosks & anonymous QR | worker session (Sonnet) `session_01VEtrwnnE8D5hXz8EhfBbBK` | `claude/p1-adr-devices-qr` | writing |
| `apps/web` shell (EN/AR RTL, Keycloak OIDC) | worker session (Sonnet) `session_01VEtrwnjYtYpB9ML2z8Jw6e` | `claude/p2-web-shell` | building; told to merge main |
| ADR-0009 hosting (UAE residency) + staging plan | worker session (Sonnet) `session_01VEtrwj29vJYUWxvsMwKWH9` | `claude/p2-hosting-adr` | researching |
| API hardening round 1 (helmet, 4xx allowlist, typed test doubles) | foundation worker (Sonnet) `session_01VEtrwitjvb1Lx3zykshf5q` | `claude/p2-api-hardening` | briefed |
| Threat model + ASVS 5.0 control map | worker session (Sonnet) `session_01VEtrwkLjQQnbTcE4Tus4pP` | `claude/p3-threat-model` | writing |
| Government progress-report research + repo settings | owner's local session (L-027, L-028) | `claude/p1-gov-progress-research` | brief and addendum handed to the owner |

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (titles start with `P1`, `P2` or `P3`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
