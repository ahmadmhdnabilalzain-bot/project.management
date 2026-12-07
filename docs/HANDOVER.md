# Handover

**Last updated:** 2026-12-07, late night (active work refreshed after L-052 and L-053). Since the last update, 43 PRs have merged, from #42 to #109. Main now holds every R1 module design except a few under review, ADR-0014 to ADR-0018, the API core with the policy service, outbox, attachments slice 1 and NumberingService, the web frame with the demo deployment and Helm chart, and the R1 scope sign-off list. The owner added L-051: the interface follows the owner's MubinFlow app, and the product is named "MubinFlow - Project Management". The binding technical rulings now live in `docs/design/RULINGS.md`. Leading session: `session_01VEtrwmMHAftPqPrYpHp3np`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product:** a UAE construction project-management platform, meant to be the only tool a site needs, sold as multi-tenant SaaS. Its name is "MubinFlow - Project Management" (L-051). The host is the investor or a consultant, and every other party is a guest (L-043, L-045). Scope ends at handover (L-042, L-049). Start with `docs/product/VISION.md`, then the ledger L-014 to L-051.
- **Phases:** Phase 0 is done. Phase 1 (specs) waits only on the owner's R1 sign-off. Phase 2 (architecture) and Phase 3 (platform core) run in parallel. Module designs (Phase 4 inputs) are mostly on main. See `docs/ROADMAP.md`.
- **On main now:**
  - specs 01 to 07, corrected from the research (#62, #88, #89), and the v2 party model (#62);
  - upgrades U-38 to U-100, the vision update and the R1 sign-off list `docs/product/r1-scope-signoff.md` (#65, #87);
  - ADR-0001 to ADR-0018, including ADR-0005, ADR-0007 and ADR-0008 amendments (#42, #64, #85);
  - API conventions (#71, re-baselined in #81);
  - designs under `docs/design/`: document control (#69), meetings and daily logs (#79), quality (#74, #82), live progress report (#75, #102), dashboards and scheduled reports (#76), forms builder (#77), signatures (#72, #98), tenant onboarding (#70, #99), blocker register (#84, #108), variations and EOT (#83), authority approvals and inspections (#96), staff and company documents (#93), demo persona entry and the synthetic demo dataset (#68, #95);
  - code: API core, policy service and outbox slice 1 (#78), redaction and the rls-no-policy rule (#55), attachments slice 1 (#58), NumberingService (#101), outbox consumers with the dead-letter queue (#103), the web frame with the Render and Neon demo and the Helm chart (#97);
  - CI: eight jobs on every PR, docs-only PRs skip CodeQL and web e2e (#100), and the governance job matches `make governance` (#105). Production refuses to start without an explicit `DEPLOYMENT_PROFILE`.
- **Rulings:** every technical ruling the leader made in review is in `docs/design/RULINGS.md`. Workers and reviewers apply it, and nobody reopens it. A new ruling goes there in the same PR that needs it.
- **New owner instruction L-051:** the look follows the owner's MubinFlow repository, a separate HR and payroll app. It has an ink-and-paper base with one viridian accent (`#0b6b57`), equal light and dark modes, status colours as text plus line plus tint, and a wordmark, monogram and favicon set. An in-process worker is porting the tokens, theme switch, fonts and brand assets to `apps/web`, with `apps/web/src/brand.ts` as the one place for the product name. That repository is a read-only reference. No code or data is copied from it.
- **Waiting on the owner:** the R1 scope sign-off, now due because #87 merged. The owner answers yes, no or later per row of `docs/product/r1-scope-signoff.md`. Also open are business questions g, i, j, k and m under Assessment.

## Background

- **Owner model:** the owner gives business direction only. The leading Claude session makes every technical decision. It delegates to Haiku and Sonnet workers: 10 to 20 in parallel (L-029, L-034, L-035), each checked about every 5 minutes. It reviews and merges green PRs without asking. The full rules are in `CLAUDE.md` and `docs/LEDGER.md`.
- **Architecture:** a TypeScript modular monolith (ADR-0004): NestJS on Fastify, PostgreSQL with FORCE RLS, Drizzle, BullMQ on Valkey, object storage and Keycloak, with React and Vite on the web and Expo on mobile.
  - Tenancy and party scope: ADR-0005 and Amendment 1. Table classes TEN, WSH, GRT, PRV, CON and TND are in RULINGS §2.
  - Hosting is portable (ADR-0012). The demo runs on Render and Neon. Production is per client, from the Helm chart, with AWS as the reference target.
  - The outbox is ADR-0013, the approval engine ADR-0014, notifications ADR-0015, search ADR-0016, document generation ADR-0017 and observability ADR-0018.
- **CI:** 8 jobs run on every PR: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build`. The ruleset requires the first four. Adding the other four is owner action 1. Run everything locally with `make check`.
- **Environment quirks:**
  - The `one-shot-prompting` plugin hook blocks any Bash command containing the words "secret" or "credentials". Write such content with the Write and Edit tools.
  - The GitHub proxy refuses branch-protection and branch-deletion API calls. The owner's local session does those (L-027).
  - The platform caps concurrent cloud sessions at about 8 to 10. A refused start leaves the session pending until it gets another message. In-process Agent-tool workers with `isolation: worktree` fill the rest.
  - **Messages to remote sessions can be lost.** Two were never processed today. After sending a brief, confirm it arrived with `list_events` (kinds user and result), and resend it marked as a resend if it did not.
  - A rerun reuses the old merge ref. After main changes (a workflow file, or the ADR sequence), the PR must merge main and push. A rerun is not enough.
  - The governance check keeps ADR numbers contiguous, so an ADR PR stays a draft until its predecessor is on main.
  - This container has no Docker, so Testcontainers integration tests run only in CI. Worker containers cannot spawn `turbo`, so workers run package checks one by one.
  - Archive a remote session once its PR has merged. `unarchive_session` brings it back for a follow-up.
- **Tooling (L-009):**
  - Agent tool workers (`model: haiku|sonnet`), and one independent Sonnet reviewer per PR. The reviewer brief template lives in the leader's scratchpad and points at `docs/design/RULINGS.md`.
  - `create_session`, `send_message` and `list_sessions children:true` for remote workers.
  - Skills: `platform-skills:github-actions` and `platform-skills:zizmor` for CI, `doc-authoring-skills:write-adr`, `soundcheck:*` and `backend-design:*` for security and backend, `ui-consistency:*` and `web-vitals-auditor:*` for frontend, and `claude-api` for the AI phase.
  - Playwright for end-to-end checks.
  - The owner's local Claude session (L-027) can browse blocked official sites and change repository settings. Brief it like a worker. It drives the browser itself and never asks the owner to click (L-028).

## Assessment

- **Risks:**
  - **Scope.** This is Procore, Aconex, Primavera reporting and a construction ERP in one, which is a multi-year build. R1 goes to a pilot first (Phase 6). `docs/product/r1-scope-signoff.md` §6 lists the cheapest rows to defer if R1 must shrink.
  - **Review is the bottleneck.** Workers finish faster than reviews. Every review runs as a parallel Sonnet agent, and the leader checks only the folds.
  - **Migration ordering.** Drizzle skips a migration whose journal `when` is older than the last one applied. Migrations are numbered in merge order, and #107 adds a test for it (RULINGS §7).
  - **Government clients (L-030).** `docs/security/government-compliance.md` lists GOV-01 to GOV-25, and several primary texts sit behind pages blocked to cloud fetches.
  - **Hosting per client (L-031).** Each client deployment is an operations job. Who runs and pays for it is owner question g.
  - **AI residency.** The named model has no UAE region. Production AI waits on owner question k, and the demo uses synthetic data only.
  - **Rule packs.** The payroll, WPS, VAT and corporate-tax engines need verified rule packs (ADR-0006) and professional review before go-live (D-13).
  - **PDPL erasure against the 10-year audit log** (D-14), and the staff-document count threshold (RULINGS §6), are counsel questions.
  - **The government progress report (L-025)** has no owner template, so its profile shows "template pending".
- **Open owner actions:**
  1. In the local session, add `lint`, `typecheck`, `test` and `build` to the `main-protection` ruleset's required checks, keeping the existing four.
  2. Sign off R1 scope: answer yes, no or later per row of `docs/product/r1-scope-signoff.md`, including G-24.
  3. When the demo goes live: create Render, Neon and Cloudflare accounts with billing. An agent follows the runbook.
  4. For the local session: verify the blocked government pages (section 6 of `docs/security/government-compliance.md`, section 7 of `docs/research/hosting-provider-matrix.md`).
  5. Business questions still open:
     - g. Who runs each host's servers? Proposal: we run each host's environment in a UAE data centre, the host pays and owns the data, and no project party gets database access.
     - i. Does the escrow bank log in read-only, or does the developer upload its release confirmations?
     - j. In-app chat: who may message whom? Proposal: people whose companies share a contract or a supervision link, plus project group channels.
     - k. May a client's drawings go to an AI model outside the UAE if that client switches hints on? Proposal: off by default, opt-in per project, and government clients only with written approval.
     - m. Do the client and consultant see a nominated subcontractor's price and payments? Until the owner answers, they stay hidden.

## Recommendation

1. **Merge as reviews clear.** #91, #92, #94, #104 and #106 have their last FIX lists, each with rulings. Re-review each when the worker pushes. MERGE verdicts merge on green.
2. **ADR chain:** ADR-0019 (#73) merges once its rerun is green. Then ADR-0020 (#66) merges main, is marked ready and merges.
3. **Code next, in merge order:** idempotency (#107, migration 0007), BFF slice 1 (0008), the `/api` prefix, the ADR-0014 engine slice 1, attachments slice 2 (siblings, project routes, virus scan, sweeper) and outbox DLQ hardening.
4. **MubinFlow theme (L-051):** review the in-process port. Check contrast in both modes, the bundle budget (200 KB) and screenshots. Then land it through the leader branch.
5. **Designs in flight:** plant hire (#90), HSE core (spec 04), the project assistant, AI review hints, and the catalogue v3 permission sweep.
6. **After the owner signs off R1:** record the sign-off in the ledger, close Phase 1 in `docs/ROADMAP.md`, and plan the Phase 4 build order from the designs on main.
7. **Still queued:** the ADR-0005 Amendment 1 follow-up for the fifth global table, the threat-model wording follow-ups from ADR-0012, and the government follow-ups (GOV-01 to GOV-25) once the local session verifies the blocked pages.

## Active work

Status words: MERGE (approved, merge on green), FIX (findings sent, worker pushing), REVIEW (re-review running), BRIEFED (no PR yet).

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| Platform idempotency and optimistic concurrency, plus the numbering test teardown fix | session `session_01VEtrwksAyaBsWQF5GdbJwq` (Sonnet) | #107 | REVIEW at 5d13cd5; teardown fix for main's flaky `test` job pushing |
| Outbox DLQ hardening | session `session_01VEtrwk4821gvvD1639BRLP` (Sonnet) | #117 | draft, in progress |
| Handover readiness and taking-over certificate | session `session_01VEtrwnu2uYjaURp7b7vXkK` (Sonnet) | #106 | REVIEW at 811b4c0; Q-14 open |
| Client decisions log and owner Monday brief | session `session_01VEtrwnbMXuTKGkTon8gzh8` (Sonnet) | #104 | REVIEW at 2ed326f |
| Material samples and approved-sample gallery | session `session_01VEtrwmDgWu1AGigWBraPwc` (Sonnet) | #94 | REVIEW at 1c00fe0 |
| Project stages and tender | session `session_01VEtrwjjZoo2U3YETHChXGc` (Sonnet) | #92 | REVIEW at 92106c4 |
| Plant and equipment hire | session `session_01VEtrwnCAX5QU1Rvvbo6eB6` (Sonnet) | #90 | REVIEW at 67903d8 |
| ADR-0020 in-app chat | session `session_01VEtrwnpATZVNUBWmZfQWrf` (Sonnet) | #66 | REVIEW at df5ee94 |
| `/api` prefix for every API route | session `session_01VEtrwn3mypyHEAzTyeDdya` (Sonnet) | #111 | REVIEW at da56719 |
| Catalogue v3 permission sweep | session `session_01VEtrwnoHdUL2YgHqpwwyom` (Sonnet) | #113 | REVIEW at 8d64e79; four leader decisions pending |
| Project assistant design | session `session_01VEtrwjQg16caA4hH67EsBZ` (Sonnet) | #116 | REVIEW at fa07063; rulings O-1 to O-6 pending |
| AI review hints design | session `session_01VEtrwiviza7xzQu8P3w4wx` (Sonnet) | #115 | REVIEW at 27af90e |
| HSE core design (spec 04) | session `session_01VEtrwjKd8zJvU83akfUrHH` (Sonnet) | #110 | FIX: GRT team members, `hse_inspections` class, permit lifecycle, lock order |
| Client IP only on security log lines (ADR-0018 O6) | session `session_01VEtrwk5dnu6Jxu1PjPCqSX` (Sonnet) | new PR | BRIEFED |
| Device attendance design: ADR-0010 Amendment 1, specs 06 and 04, `06-site-attendance.md` (L-053) | session `session_01VEtrwkAFs884UyAs3TUEZ4` (Sonnet) | new PR | BRIEFED |
| Device attendance code slice 1: registry, enrolment, signed ingest (L-053) | session `session_01VEtrwjtULN42h4ajesg7Zo` (Sonnet) | new PR | BRIEFED; slice 2 after the design and the scope platform |
| Auth-session BFF slice 1 | session `session_01VEtrwj29vJYUWxvsMwKWH9` (Sonnet) | new PR | BRIEFED (migration 0008) |
| ADR-0014 engine slice 1, after the party grant tables | session `session_01VEtrwnnE8D5hXz8EhfBbBK` (Sonnet) | new PR | BRIEFED |
| Scope platform, then attachments slice 2a | session `session_01VEtrwjA6fEZcvmEoh81E4S` (Sonnet) | new PR | BRIEFED |
| MubinFlow theme port (L-051) | in-process worker (Sonnet) | local commit 931d5f0 in an agent worktree | independent review running; lands as its own leader PR after #114 |

In-process workers live in this leader session's git worktrees (`.claude/worktrees/`). If this session ends, re-dispatch their tasks. Committed `wip/*` work is lost unless it was pushed through a PR.

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file), then `docs/design/RULINGS.md`.
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (`children: true`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
