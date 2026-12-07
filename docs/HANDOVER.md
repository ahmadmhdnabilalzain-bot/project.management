# Handover

**Last updated:** 2026-12-07 — Phase 0 closed by the leading session (`session_01VEtrwmMHAftPqPrYpHp3np`)

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Phase 0 (Foundation & governance) is done.** The repo has its operating manual, ledger, roadmap, ADRs, standards and CI, all merged to `main`.
- **Phase 1 (Product discovery) is blocked** until the owner gives business direction (see Recommendation).
- No workers are running and no PRs are open.

## Background

- **Owner model:** the owner gives business direction only. The leading Claude session makes all technical decisions, delegates to Haiku and Sonnet workers (at most 10 in parallel, checked about every 5 minutes), and reviews and merges green PRs without asking. Full rules: `CLAUDE.md` and `docs/LEDGER.md` (L-001 to L-013).
- **Repo:** public until the build is finished (L-008). `main` is the trunk and every change lands by squash-merged PR.
- **Key decisions:** ADR-0001 (we use ADRs), ADR-0002 (agent orchestration model), ADR-0003 (the repo holds all project state). See `docs/decisions/README.md`.
- **CI** (`.github/workflows/ci.yml`): `markdown-lint`, `governance` (structure checks for these docs, plus unit tests), `secret-scan` (gitleaks over full history), `workflow-lint` (actionlint and zizmor). Run the same checks locally with `make check`.
- **Tooling found useful (L-009):**
  - Agent tool with `model: haiku|sonnet` for in-checkout workers.
  - `create_session` / `send_message` / `list_events` (claude-code-remote) for long-running remote sub-sessions.
  - Skills: `platform-skills:github-actions`, `platform-skills:zizmor` for CI, `doc-authoring-skills:write-adr` for ADRs, `soundcheck:*` and `backend-design:*` for security and backend review, `ui-consistency:*` and `web-vitals-auditor:*` for frontend work.
  - Playwright MCP for end-to-end checks.
  - Not yet authorised in this account: CodeRabbit and Context7 MCP servers (each needs a sign-in on claude.ai before use).

## Assessment

- **Done:** governance and CI foundation (see `docs/ROADMAP.md` › Phase 0).
- **Risks and gaps:**
  - The product scope is undefined, so no stack or architecture decision should be made yet.
  - The repo has no licence, so by default it is "all rights reserved" even though it is public. The owner should decide (see open questions).
- **Open questions for the owner (business only):**
  1. Who is the product for? For example: software teams, agencies, construction, internal company use, freelancers.
  2. What core problem must version 1 solve better than existing tools, and which tools are we competing with?
  3. What does the MVP include? Pick the must-have capabilities (tasks/boards, Gantt/timeline, time tracking, resource planning, client portal, AI assistance, and so on).
  4. Platforms: web only, or also mobile apps? Is there a target launch date?
  5. Business model: SaaS subscription, one-off licence, or internal tool? Single-tenant or multi-tenant?
  6. Licence: keep the code proprietary even while the repo is public, or open-source it (which licence)?

## Recommendation

1. Get the owner's answers to the open questions above and record each one verbatim in `docs/LEDGER.md`.
2. Run Phase 1: turn the answers into `docs/product/BRIEF.md` (problem, personas, MVP scope with acceptance criteria, non-goals, success metrics) plus a short competitive scan. Use Sonnet workers for research and drafting; the leader reviews.
3. Run Phase 2: stack and architecture ADRs, monorepo scaffolding and code CI (typecheck, lint, test, build). Then extend the required checks on `main`.

## Active work

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| *(none)* | — | — | — |

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. A sub-session or branch with no live owner gets re-dispatched or closed, and the table gets updated.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phase in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
