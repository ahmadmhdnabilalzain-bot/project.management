# 0003. Repository as the single source of project state

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-010 and L-011

## Context

The owner switches Claude accounts often (L-010). A new session starts with no
memory of earlier chats, sub-sessions or decisions. Anything stored only in a
chat, a personal memory feature or an account-scoped tool is lost when the
account changes. The owner also requires every instruction to be recorded
(L-011).

## Decision

All project state lives in the repository, versioned with the code:

- `CLAUDE.md` is the entry point. Claude Code loads it automatically, and it
  imports `docs/HANDOVER.md` with the `@docs/HANDOVER.md` directive, so a new
  session sees the current state without being asked to look.
- `docs/HANDOVER.md` holds the current state in SBAR form (Situation,
  Background, Assessment, Recommendation), plus active work and resume steps.
- `docs/LEDGER.md` is the append-only, verbatim log of owner instructions.
- `docs/ROADMAP.md` holds phases and their status. `docs/decisions/` holds the ADRs.
- `scripts/check_governance.py` runs in CI and fails the build when these files
  are missing or malformed: ledger IDs, dates and statuses, handover sections
  and date, roadmap statuses, ADR numbering and index.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Claude memory features or account-level notes | Built in | Tied to one account and invisible to the next | Fails L-010 |
| GitHub Issues/Projects as the tracker | Good UI | Some rate-limited API surfaces, and no auto-load into sessions | Can complement later, but not the source of truth |
| A task tracker CLI database in the repo | Structured | Needs tool installs in every environment, and the owner can't read it easily | Plain markdown is the most portable |

## Consequences

- **Positive:** a new account resumes by reading one auto-loaded file. The owner can read the state on GitHub with no tooling, and history comes free with git.
- **Negative:** keeping the docs current costs some time, and the handover must stay short because it loads into every session's context.
- **Follow-ups:** a handover update is a required step at the end of every phase (`docs/AGENT_PLAYBOOK.md`).
- **Revisit when:** the handover goes over about 150 lines (split it), or the team adopts an issue tracker that can be mirrored into the repo.
