# 0002. Agent orchestration model

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, within rules set by the owner (L-001 to L-007, L-013)

## Context

The owner has set how work is organised. A leading Claude session is tech lead
(L-001) with full technical authority (L-005). It delegates to Haiku and Sonnet
workers (L-002, L-013), at most 20 at once (L-029, which raised the cap of 10 set by L-003), checks on them every 5
minutes (L-004), and reviews and merges their work itself (L-007). The owner
only gives business direction (L-006). This ADR turns those rules into
mechanics.

## Decision

1. **Tiers.** The leader (the most capable model available, currently an
   Opus-class model) handles architecture, ADRs, ambiguous problems, security
   design, final review and merge. **Sonnet** workers handle implementation that
   needs judgment: features, refactors, debugging, CI and infra, research, and
   first-pass review. **Haiku** workers handle fully specified, mechanical work.
   The rule of thumb: if the brief can't specify the exact output, it isn't a
   Haiku task. After one failed attempt, a task moves up one tier.
2. **Two execution modes.**
   - *In-process sub-agents* (the Agent tool) for tasks inside the current
     checkout. Each worker owns a disjoint set of files and runs no git
     commands that change state, and the leader commits. When file sets could
     overlap, workers run in an isolated git worktree.
   - *Remote sub-sessions* (separate cloud sessions) for long-running,
     independent workstreams. Each one works on its own branch
     `claude/p<phase>-<slug>` and opens a draft PR. The leader checks them
     about every 5 minutes through scheduled check-ins and the session event
     log. In-process agents notify the leader when they finish, and the leader
     also checks their task status on the same cadence.
3. **Concurrency cap.** No more than 20 workers at once, across both modes (L-029).
4. **Briefs.** Every task uses the template in `docs/AGENT_PLAYBOOK.md`: goal,
   owned files, forbidden files, acceptance criteria, verification commands and
   report format.
5. **Merge authority.** Only the leader merges. A merge needs green required CI
   checks and a leader review against the brief and
   `docs/ENGINEERING_STANDARDS.md`. PRs are squash-merged into `main`, which is
   protected: required checks, linear history, no force-push, and enforcement
   for admins too.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Leader does everything itself | No coordination overhead | Slow, and against L-002 and L-013 | Owner rule |
| Every worker opens its own PR, even for small tasks | Uniform | Too many PRs and slower phases for small tasks | Use PRs per workstream, not per file |
| Workers merge their own PRs | Faster | Nobody reviews, and quality drifts | Against L-007 |

## Consequences

- **Positive:** independent work runs in parallel, cheap models do cheap work, and one reviewer keeps quality consistent.
- **Negative:** the leader's review is a bottleneck, and briefs cost time to write. Workers can be confidently wrong, so the leader re-runs key verification commands instead of trusting worker reports.
- **Follow-ups:** record active workers in `docs/HANDOVER.md` › Active work so a new account can take over mid-phase.
- **Revisit when:** review queues stall phases, or a model tier change makes the tiering rule obsolete.
