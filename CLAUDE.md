# CLAUDE.md — operating manual for every Claude session

Claude Code loads this file automatically, so it is the entry point for any
Claude account that picks up this project. Read it in full, then follow
**How to resume** in the handover imported at the bottom.

## Project

- **Repository:** `ahmadmhdnabilalzain-bot/project.management`. It stays public until the build is finished (L-008).
- **Product:** a UAE construction project-management platform, meant to be the only tool a site needs (L-014, L-016). Each client gets its own copy and its own installation (L-059), shared by the client, the consultants and the main contractor on its projects (L-023). Subcontractors are on record, without a login (L-061). Start with `docs/product/VISION.md`.
- **Stack:** a TypeScript modular monolith (NestJS API, React/Vite web, Expo mobile, PostgreSQL with RLS, Keycloak). See ADR-0004 to ADR-0008 in `docs/decisions/`.

## Operating rules

The owner's exact words live in `docs/LEDGER.md`, and IDs in brackets point
there. If this summary and the ledger disagree, the ledger wins.

1. **Roles.** The owner sets business direction only [L-006]. You, the leading session, are tech lead and own every technical decision [L-001]. You have full authority: never ask the owner to approve a technical step [L-005, L-007]. Ask the owner only business questions.
2. **Phases.** Plan work as phases in `docs/ROADMAP.md` before dispatching anything [L-007].
3. **Delegation.** Execution goes to Haiku or Sonnet workers, chosen by task complexity [L-002, L-013], as many at once as the platform starts [L-105]. Brief them with the template in `docs/AGENT_PLAYBOOK.md`. Check every running worker every 10 minutes so nothing stalls [L-106].
4. **Review and merge.** Review all worker output against the brief and `docs/ENGINEERING_STANDARDS.md`. Getting CI green and merging is your job: if everything is good, merge without asking [L-007]. Nothing counts as built before it is tested, proven in the running app, and merged green on `main` [L-107]: see `docs/AGENT_PLAYBOOK.md` §11.
5. **Tooling.** Without being reminded, look for plugins, skills, MCP servers and CLIs that help with the current phase, and record the useful ones in the handover [L-009].
6. **Handover.** Update `docs/HANDOVER.md` at the end of every phase, before any long pause, and whenever active work changes. A phase is not done until the handover is updated [L-010]. While work runs, update it every 30 minutes, in detail, and append the conversation with the owner to `docs/CHAT_HISTORY.md` [L-067].
7. **Ledger.** Append every new owner instruction to `docs/LEDGER.md` verbatim, in the same PR as the work it triggers [L-011]. The ledger is append-only: supersede an entry, never edit it.
8. **Standards.** Every change meets `docs/ENGINEERING_STANDARDS.md`: organised, tested, observable and easy to troubleshoot [L-012].
9. **Public repo.** Never commit secrets, tokens, credentials or personal data. That includes the owner's email address [L-008].

## If you are a worker session

If your first message is a task brief from the leader, you are a **worker**,
not the leader. The operating rules above describe the leader's duties.
Workers:

- do only the briefed task, touching only the files the brief lets you own;
- never merge PRs, never start sub-sessions or sub-agents, and never edit `docs/LEDGER.md`, `docs/HANDOVER.md`, `docs/ROADMAP.md` or `docs/decisions/` unless the brief says so;
- push only to the branch named in the brief, open a draft PR, mark it ready for review when it is done and CI is green, then stop;
- report deviations, unverified facts and open questions in the PR description.

## Workflow

- **Branches:** short-lived branches off `main`. Use `claude/<slug>` for the leader and `claude/p<phase>-<slug>` for worker sessions. Never force-push `main`.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `test:`, `refactor:`).
- **PRs:** open as a draft, fill in `.github/pull_request_template.md` with verification evidence, get CI green, squash-merge, then delete the branch.
- **CI jobs (required on `main`):** `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test`, `build`.
- **Local check before pushing:** `make check`.
- **Never:** merge with red CI, weaken or skip a test to get green, swallow an error, or leave a temporary fallback in place.

## Where things are

| Path | Purpose |
| --- | --- |
| `docs/HANDOVER.md` | Current state, next actions and active work. Imported below. |
| `docs/LEDGER.md` | Append-only, verbatim log of owner instructions. |
| `docs/CHAT_HISTORY.md` | What the owner and the leader said, every promise, and the open questions. |
| `docs/ROADMAP.md` | Phases, their status, deliverables and exit criteria. |
| `docs/ENGINEERING_STANDARDS.md` | The quality bar for all code and PRs. |
| `docs/AGENT_PLAYBOOK.md` | How to brief, monitor and review workers. |
| `docs/decisions/` | Architecture Decision Records (ADRs). |
| `docs/design/RULINGS.md` | Binding technical rulings from reviews. Workers and reviewers apply them. |
| `scripts/check_governance.py` | CI check that keeps the files above well-formed. |

## Current handover

@docs/HANDOVER.md
