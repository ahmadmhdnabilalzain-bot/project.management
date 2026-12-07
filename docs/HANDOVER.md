# Handover

**Last updated:** 2026-12-07, near midnight. The R1 module build has started (L-054): ten new workers took wave 0 and wave 1 slices of `docs/product/r1-build-plan.md`. Earlier, #90, #120, #121, #124, #125, #126, #130, #131, #133 and #135 merged: the plant-hire and device-attendance designs (ADR-0010 Amendment 1), the scope platform with table-class fitness rules, the shared redaction module, the R1 coverage matrix with its sync check, the outbox consumer fixes, the policy follow-ups and the rule that the client IP never enters the audit log. Five gap workers are closing the R1 coverage gaps. The binding technical rulings live in `docs/design/RULINGS.md`. Leading session: `session_01VEtrwmMHAftPqPrYpHp3np`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product:** a UAE construction project-management platform, meant to be the only tool a site needs, sold as multi-tenant SaaS. Its name is "MubinFlow - Project Management" (L-051). The host is the investor or a consultant, and every other party is a guest (L-043, L-045). Scope ends at handover (L-042, L-049). Start with `docs/product/VISION.md`, then the ledger L-014 to L-051.
- **Phases:** Phase 0 is done. The owner signed off R1 (L-052) and added device attendance (L-053). Phase 1 closes when the R1 coverage matrix (`docs/product/r1-coverage.md`) has no gaps left. Phase 2 (architecture) and Phase 3 (platform core) run in parallel. Module designs (Phase 4 and 5 inputs) are on main. See `docs/ROADMAP.md`.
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
- **R1 coverage (L-052):** every signed-off item maps to its design section, its acceptance criteria and its demo story in `docs/product/r1-coverage.md`. `scripts/check_r1_coverage.py` runs in `make governance`, and a `prN:` path prefix fails once that path is on main. Open gaps at #133: NO_SPEC 5, NO_AC 9, NO_DEMO 17, CONFLICT 8. Five gap workers are closing them (Active work). Seed wave 2 (U-39, U-43, U-47, U-48a, U-49a, U-51, U-86) follows when designs B to D merge.
- **Waiting on the owner:** business questions g, i, j, k and m under Assessment, O-2, the attendance terminal brands, and the Render, Neon and Cloudflare accounts.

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

1. **Merge as reviews clear.** Each code PR has one independent Sonnet reviewer and merges on green. Migrations land in this order: 0010 #132 (device attendance), 0011 #122 (BFF), 0012 #123 (attachments slice 2), 0013 #134 (engine slice 1). Each merges main and renumbers after its predecessor (RULINGS §7).
2. **Close the R1 coverage gaps.** Review the five gap PRs against their briefs and RULINGS. Then brief seed wave 2 from the seed lists in designs B to D.
3. **Plan the module build (Phases 4 and 5).** The platform core is nearly done: tenancy, policy, scope, outbox, idempotency, numbering, attachments, redaction, and soon the BFF, engine and telemetry. Next is a build order of module slices from the designs on main, demo-first: document control and the review chain with stamps, then meetings, daily logs and blockers, then quality (WIR, NCR, MIR), the live progress report and the role dashboards. Each slice ships its demo seed and an end-to-end test of its demo story.
4. **Observability:** slice 3 (exporter wrapper, value canary and blocklist) after #136, then slice 4 (metric-label allow-list).
5. **Follow-ups queued:** the domain-error 5xx detail fix (`claude/p3-domain-error-detail`), the threat-model wording from ADR-0012, and the government follow-ups (GOV-01 to GOV-25) once the local session verifies the blocked pages.

## Active work

Status words: MERGE (approved, merge on green), FIX (findings sent, worker pushing), REVIEW (re-review running), BRIEFED (no PR yet).

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| ADR-0018 slice 3a, then 3b stacked | session `session_01VEtrwo2sh5V7dSHpjmiwLo` (Sonnet) | #143, `claude/p3-obs-slice3b` | FIX: Emirates ID and IP value rules, surfaced scrub failures, event names |
| Device attendance follow-ups: HTTP cases, unsafe-number forms, vector cleanups | session `session_01VEtrwjtULN42h4ajesg7Zo` (Sonnet) | `claude/p4-attendance-ingest-followups` | BRIEFED |
| Auth-session BFF slice 1 (ADR-0011) | session `session_01VEtrwj29vJYUWxvsMwKWH9` (Sonnet) | #122 | MERGE as 0011 (told to merge main and renumber) |
| Attachments slice 2 | session `session_01VEtrwjA6fEZcvmEoh81E4S` (Sonnet) | #123 | MERGE after #122, as 0012; then the 5xx detail follow-up |
| ADR-0014 engine slice 1 | session `session_01VEtrwnnE8D5hXz8EhfBbBK` (Sonnet) | #134 | MERGE after #123, as 0013; P-CON-1 follows it |
| Gap A: demo seed wave 1 | session `session_01VEtrwoDyBjF4Spa9V3ykUF` (Sonnet) | #144 | FIX: seed slots 14 (tender) and 15 (samples), merge main |
| Gap D: dashboards and site operations (U-40, U-41, U-44, U-51) | session `session_01VEtrwnfL9K4W2hpcG4bnLp` (Sonnet) | #142 | FIX: `mine` intersected with read rights, define `secretPath`, R10 publication definers |
| Gap E: small fixes (U-65, G-24, U-71) | session `session_01VEtrwmHM2LmB5wRRuyXzCV` (Sonnet) | #139 | FIX: no-contract NCR decision needs reason, audit, `ncr:decide_cost` and separation of duties |
| P-HOT: module registry and per-module hot spots | session `session_01VEtrwjUFZXwhhE62X9pVNi` (Sonnet) | #146 | REVIEW; the same session builds M02-1 and M07-1 stacked on it (`claude/p4-module-skeletons`) |
| P-PTY: party catalogue v2 in code | session `session_01VEtrwie6NNyAtVyfGPSVis` (Sonnet) | `claude/p3-party-catalogue` | BRIEFED |
| P-MIG: draft migration lane | session `session_01VEtrwkTEKLtArA3frZKowG` (Sonnet) | `claude/p3-migration-lane` | BRIEFED, working |
| P-MG and P-CAL: money guard, working calendar | session `session_01VEtrwmKGNFq1zdG5YRbabb` (Sonnet) | `claude/p3-money-guard-calendar` | BRIEFED, working |
| P-KEY: key port, data keys, column encryption | session `session_01VEtrwim73eHzz42UwiSiKL` (Sonnet) | `claude/p3-key-port` | BRIEFED, working |
| P-CAT: permission catalogue batch | session `session_01VEtrwmyu4kTBUhU5bwS6B7` (Sonnet) | `claude/p3-permission-catalogue` | BRIEFED, working |
| P-GRT: record party grants | session `session_01VEtrwixHkpPYCrdt9gD9hJ` (Sonnet) | `claude/p3-record-grants` | BRIEFED, working |
| M03-1: `@pm/signature-core` | session `session_01VEtrwkAGbs64joidz6iLN3` (Sonnet) | `claude/p4-signature-core` | BRIEFED, working |
| M04-1: progress domain package | session `session_01VEtrwigNnjqqHaxbMsYEc8` (Sonnet) | `claude/p4-progress-core` | BRIEFED, working |
| M18-1: `@pm/forms` DSL and expression engine | session `session_01VEtrwj1Q2Xvnab35jrwzHi` (Sonnet) | `claude/p4-forms-dsl` | BRIEFED, working |
| M09-2: `packages/charts` | session `session_01VEtrwnJGNqjHN41mu4R2BV` (Sonnet) | `claude/p4-charts` | BRIEFED, working |
| M09-1 then M12-1a: dashboard contracts, authority rule data | session `session_01VEtrwnUEteDwEMD8eiGW1A` (Sonnet) | `claude/p4-dashboard-contracts`, then `claude/p4-authority-rules` | BRIEFED, working |
| Merged this round | leader | #90, #120, #121, #124, #125, #126, #130, #131, #133, #135, #137, #138, #140, #141, #132, #136, #145 | done; archive their sessions |

In-process workers live in this leader session's git worktrees (`.claude/worktrees/`). If this session ends, re-dispatch their tasks. Committed `wip/*` work is lost unless it was pushed through a PR.

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file), then `docs/design/RULINGS.md`.
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (`children: true`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
