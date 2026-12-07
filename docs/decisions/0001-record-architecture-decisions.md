# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session

## Context

Different Claude sessions on different accounts build this project
(L-010), and none of them remembers earlier sessions. A decision that lives
only in a chat transcript is lost: the next session either re-litigates it or
breaks it without knowing it existed.

## Decision

Record every decision that is hard to reverse or surprising without its context
as an Architecture Decision Record in `docs/decisions/`. Use the format in
`TEMPLATE.md`, a lightweight variant of Michael Nygard's ADR format. ADRs are
numbered sequentially, indexed in `docs/decisions/README.md`, and never
rewritten once accepted: a new ADR supersedes the old one. CI
(`scripts/check_governance.py`) enforces the structure.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Decisions in PR descriptions only | No extra files | Hard to find and impossible to supersede cleanly | Lost across sessions |
| A single `DECISIONS.md` file | One place to look | Merge conflicts when workers run in parallel, and the file grows without bound | Scales poorly |
| A wiki | Rich editing | Lives outside the repo, so it isn't versioned with the code and agents can't reach it reliably | Breaks ADR-0003 |

## Consequences

- **Positive:** any session can learn why the system looks the way it does in minutes.
- **Negative:** a small writing cost for each significant decision.
- **Follow-ups:** Phase 2 must produce ADRs for the stack, hosting, data store, auth, tenancy and observability.
- **Revisit when:** ADRs are written but nobody reads them. Then fold the key ones into `CLAUDE.md`.
