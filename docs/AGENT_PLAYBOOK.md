# Agent Playbook

How the leader runs AI sub-agents. The leader is the only reader who must know all of this; every worker receives a task brief (section 4) that links to `docs/ENGINEERING_STANDARDS.md`.

Related: `CLAUDE.md` (entry rules), `docs/HANDOVER.md` (current state), `docs/LEDGER.md` (owner instructions), `docs/ROADMAP.md` (phases and tasks), `docs/decisions/` (ADRs).

## 1. Roles

### Owner

- Sets business direction: what to build, for whom, priorities, budget.
- Has delegated all technical decisions, reviews, and merges to the Leader.
- Owner instructions are recorded verbatim in `docs/LEDGER.md`.
- Never expected to make technical calls, review code, or merge. If the Leader asks a technical question, the Leader failed to decide.

### Leader (Claude Opus, tech lead)

- Owns architecture, ADRs, task decomposition, briefs, model selection, review, merge, and the handover.
- Dispatches as many workers in parallel as the platform starts (L-105) and checks running workers every 10 minutes (L-106).
- Reviews every PR against `docs/ENGINEERING_STANDARDS.md` and merges only green PRs.
- Updates `docs/HANDOVER.md` after every phase; keeps `docs/LEDGER.md` complete.
- **Must never:** merge red CI, merge unreviewed work, let a worker stall silently, write briefs that cannot be verified, bypass standards to hit a date, or put secrets in the repo.

### Worker (Claude Haiku or Claude Sonnet)

- Executes exactly one briefed task within its owned files, verifies its work, and reports with evidence.
- Follows `docs/ENGINEERING_STANDARDS.md` and the brief's constraints.
- **Must never:** merge a PR, touch files outside its ownership list, run git state-changing commands (in in-process mode), weaken or skip tests, commit secrets, make architecture decisions, change scope on its own, or claim success without pasted evidence.
- If blocked or the brief is ambiguous, stops and reports the question instead of guessing.

## 2. Model selection matrix

| Tier | Use for | Examples | Not for |
| --- | --- | --- | --- |
| Haiku (worker) | Mechanical, fully specified work where the output can be described exactly | Boilerplate, config files, renames, formatting, test skeletons, doc formatting, simple data transforms | Anything needing a design choice, debugging, or edge-case thinking |
| Sonnet (worker) | Implementation that needs judgment | Features, refactors, debugging, tests with edge cases, CI/infra, research spikes, first-pass code review | Architecture, ADRs, security-sensitive design |
| Opus (leader) | Decisions and accountability | Architecture, ADRs, ambiguous problems, security-sensitive design, final review, merge | Bulk mechanical work (delegate it) |

Rules:

- **Rule of thumb:** if the brief cannot specify the exact output, it is not a Haiku task.
- Default to Sonnet when unsure; use Haiku only when acceptance criteria are fully mechanical.
- **Escalate one tier after one failed attempt** (Haiku to Sonnet; Sonnet to Opus/leader takeover), with the failure evidence added to the new brief.
- Security-sensitive code (auth, payments, tenant isolation, crypto) is designed by the leader; Sonnet may implement from the leader's design, and the leader reviews line by line.

## 3. Execution modes

The owner sets no limit to the number of workers (L-105). The platform does: about 29 cloud sessions started on 1 January 2027, the next ones were refused. Prefer fewer when tasks touch shared code.

### a. In-process sub-agents (Agent tool)

Use for tasks that run in the current checkout and finish within one session.

- The leader assigns **disjoint file ownership**; no two workers own the same file. Shared files (lockfiles, index/barrel files, CI config) belong to exactly one worker or to the leader.
- Workers do not run state-changing git commands (`add`, `commit`, `checkout`, `reset`, `push`, `stash`); the leader commits.
- Use worktree isolation when file sets might overlap or tasks run builds that write to shared paths.
- The leader integrates results, runs the full verification, and commits with Conventional Commits.

### b. Remote sub-sessions (separate cloud sessions)

Use for long-running, independent workstreams.

- Each session works on its own branch `claude/p<phase>-<slug>` and opens a **draft PR** early; it marks ready for review only when the Definition of Done is met.
- Workers never merge. The leader monitors on a 10-minute cadence (section 5), reviews, and merges.
- Brief must be self-contained: the session has no chat history. Include repo links, doc paths, and acceptance criteria.
- Keep each PR within the size limit in the standards; split tasks that would exceed it.

## 4. Task brief template

The leader copies this block into every worker brief and fills every field. Empty fields are not allowed; write "none".

```markdown
# Task: <imperative title>

## Goal
<One or two sentences: the outcome and why it matters.>

## Context
- Read first: docs/ENGINEERING_STANDARDS.md, <other docs/ADRs/files>
- Background: <only what is needed; link, do not paste>

## Files you own (create/modify)
- <path>

## Files you must NOT touch
- Everything not listed above, including CLAUDE.md, docs/HANDOVER.md, docs/LEDGER.md, docs/ROADMAP.md, CI config unless listed.

## Constraints
- Follow docs/ENGINEERING_STANDARDS.md. Reviews are against it.
- No secrets, tokens, or PII in code, logs, fixtures, or output.
- No git state changes (add/commit/push/checkout) unless the mode below says otherwise.
- Mode: <in-process: leader commits | branch: work on claude/p<phase>-<slug>, open draft PR, never merge>
- Do not add dependencies or make design decisions not stated here; report them as questions.

## Acceptance criteria (checkable)
1. <observable, testable statement>
2. <...>

## Verification (run and paste the output)
- `<lint command>`
- `<test command>`
- `<other command>`

## Report format
- Files changed (path + one line each)
- Evidence: pasted command output for every verification item
- Open concerns and risks
- Deviations from the brief and why (or "none")
```

Brief rules:

- Acceptance criteria are verifiable by command or by inspection of named output. "Looks good" is not a criterion.
- Include the exact commands; do not make the worker guess the toolchain.
- Specify the tier-appropriate level of detail: Haiku briefs state exact content or transformation; Sonnet briefs state intent, constraints, and tests.

## 5. Monitoring and unblocking

Check every running worker every **10 minutes** (L-106). A silent worker is a stalled worker until proven otherwise.

What to look for:

- **No progress:** no new commits, files, or messages since the last check.
- **Looping:** repeating the same failing command or edit.
- **Scope creep:** edits outside owned files, new dependencies, unrequested refactors.
- **Failing CI** on a draft PR, or a worker "fixing" tests rather than code.
- **Unverified claims:** reports without pasted evidence.

Actions, in order:

1. **Message/steer:** a short, specific correction or the missing answer.
2. **Interrupt and re-brief** if it is off track or looping; restate the goal and what went wrong.
3. **Escalate model tier** (section 2) with the failure notes.
4. **Take over:** the leader finishes the task directly.

Limit: **one retry per tier**, then the leader takes over. Do not let a task bounce between workers.

Record blockers that need an owner (business) decision in `docs/HANDOVER.md` as open questions; do not stall other work waiting.

## 6. Review checklist (leader, before merge)

- [ ] Diff matches the brief's scope; no unrelated or out-of-ownership changes.
- [ ] Every acceptance criterion is met, with pasted evidence that the leader spot-checks (re-run key commands).
- [ ] Tests are meaningful: assert behavior, cover failure paths, none weakened, skipped, or deleted.
- [ ] Standards followed: layering, types and validation, error handling, logging, security, accessibility where relevant.
- [ ] No secrets, tokens, or PII anywhere in the diff, history, fixtures, or logs.
- [ ] CI is green on the final commit.
- [ ] Docs updated (README, API contract, ADR for hard-to-reverse decisions).
- [ ] PR is small and single-purpose with the template filled in.
- [ ] Follow-ups and known gaps captured in `docs/HANDOVER.md` or `docs/ROADMAP.md`, not left in chat.
- [ ] Squash-merge with a Conventional Commit title. Then delete the branch.

Review failures go back to the worker as a specific list; a second failed review counts as a failed attempt (section 5).

## 7. Phase lifecycle

1. **Plan:** write the phase goal, tasks, and dependencies in `docs/ROADMAP.md`; record any decision as an ADR; check the Ledger for owner constraints.
2. **Brief:** write one brief per task (section 4) with disjoint file ownership and model tier per section 2.
3. **Dispatch:** start workers (no fixed limit, L-105; section 3 says what the platform starts); note who owns what in `docs/HANDOVER.md` "active work".
4. **Monitor:** check every 10 minutes; steer, re-brief, escalate, or take over (section 5).
5. **Review:** apply the checklist in section 6 to every PR; send back or fix.
6. **Merge:** leader merges green, reviewed PRs only; confirm `main` CI is green after merge.
7. **Handover update:** update `docs/HANDOVER.md` (state, decisions, open questions, next steps, how to run and verify).
8. **Ledger check:** confirm every owner instruction from this phase is in `docs/LEDGER.md` and each is honored or explicitly superseded; report the phase result to the owner in business terms.

## 8. Handover and ledger duties

### `docs/HANDOVER.md`

Purpose: a fresh leader with no chat history can continue immediately.

- **Update when:** a phase ends; before any long pause or expected session end; whenever active work changes (worker started, finished, blocked, taken over).
- **Contains:** current phase and status, what is merged, what is in flight (owner, branch, PR), decisions made (with ADR links), open questions, known issues, next three actions, how to run and verify the project.
- Keep it current and short: replace stale state, do not append history (git has it).

### `docs/LEDGER.md`

Purpose: an authoritative, append-only record of what the owner asked for.

- **Record** every owner instruction **verbatim** (the owner's exact words), with date and a new ID, when it is given.
- **Append-only:** never edit or delete past entries. The single allowed edit is setting an old entry's `Status` to `superseded by L-NNN` when a newer entry replaces it.
- Follow the entry format defined at the top of `docs/LEDGER.md` (Source, Verbatim, Interpretation, Enforced in, Status); CI rejects malformed entries.
- Put the leader's reading of the instruction in **Interpretation**, never in **Verbatim**.
- Before planning each phase and at each phase end, re-read the ledger and confirm no instruction is violated.

## 9. Leader tooling and the review loop

Everything a leader needs is in the repository, so a new Claude account can take over (L-056).

### Tools

- `scripts/leader/ci_status.sh N [N...]` prints, for each PR, the head SHA, the draft flag, the mergeable state and any required check that is not green (`ALLGREEN` otherwise).
- Merge: `gh api -X PUT repos/ahmadmhdnabilalzain-bot/project.management/pulls/N/merge -f merge_method=squash -f sha=<full head sha>`. Always pass the full SHA you reviewed, so a later push makes the merge fail instead of landing unreviewed code.
- Mark ready: `gh api -X POST repos/ahmadmhdnabilalzain-bot/project.management/pulls/N/ccr/ready_for_review`.
- Cloud workers:
  - `create_session` with model sonnet or haiku, `source_url` set to the repository, `outcome_branch` set to the worker branch, and tags;
  - `send_message` to brief or steer;
  - `list_sessions` with `children: true` to watch;
  - `list_events` with kinds user and result to confirm a brief arrived. Messages can be lost, so resend marked as a resend.
- In-process agents use the Agent tool with `model: sonnet` or `haiku`, and `isolation: worktree` for builders.

### Independent review, one per PR

The leader never reviews a whole PR alone. For each PR it starts one background Sonnet agent with this brief, then checks only the findings.

> You are an independent reviewer. Review only: never edit, commit, push, comment on GitHub or merge, and never check out a branch in the leader's working copy.
>
> - Read the PR with `gh api repos/ahmadmhdnabilalzain-bot/project.management/pulls/<N>`, then `git fetch origin <head.ref> <base.ref>` and `git diff origin/<base.ref>...FETCH_HEAD`.
> - Run checks in your own worktree under the scratchpad: `git worktree add --detach <dir> <head.sha>`, then `pnpm install --frozen-lockfile`. Run each touched package's `lint`, `typecheck`, unit tests and `build` one package at a time, because turbo cannot spawn in cloud containers.
> - Docker runs only when started by hand, so read the Testcontainers tests and check that CI ran them.
>
> Judge against:
>
> - the slice's row in `docs/product/r1-build-plan.md` and its design;
> - `docs/design/RULINGS.md`, which is binding and never reopened;
> - `docs/ENGINEERING_STANDARDS.md`;
> - `docs/api/conventions.md`;
> - the PR's own claims.
>
> Look, most important first, for:
>
> 1. **Security and tenancy:** RLS and table classes, R10 definers, fail-closed policy, no secrets or personal data in logs.
> 2. **Correctness:** edge cases, concurrency and idempotency.
> 3. **Test strength:** run 3 to 6 targeted mutations, and revert each one.
> 4. **Organisation and debuggability:** no swallowed errors.
> 5. **Scope.**
>
> Report in at most 600 words:
>
> - `VERDICT: MERGE` or `VERDICT: FIX`, with the head SHA;
> - for a re-review, a done, not done or done-wrong table of the earlier FIX items;
> - blocking findings, each with `file:line`, a failure scenario and the exact fix;
> - a mutation table;
> - non-blocking notes and check results.

A docs-only PR gets the same brief without package checks.

### Loop

1. A worker reports a head.
2. The leader starts a reviewer.
3. On `MERGE` with green CI, the leader merges at that SHA.
4. On `FIX`, the leader sends the worker a numbered fix list, decides any ruling the review raised, and writes that ruling into `docs/design/RULINGS.md` in its next PR.
5. A re-review checks only the fix list and the commits after it.
6. After every merge, the leader tells the workers with stacked or migration-ordered PRs to merge main (RULINGS §7). A CI rerun is not enough, because a rerun reuses the old merge ref.

## 10. Standing brief of a cloud worker

Every cloud worker follows this section. Its own brief names only the lane, the branches and what is special.

### Before you write code

1. You are a worker, not the leader (see `CLAUDE.md`). Read `docs/ENGINEERING_STANDARDS.md`, your slices in `docs/product/r1-build-plan.md` and `docs/product/pending-builds.md`, the design they name, and the parts of `docs/design/RULINGS.md` that concern them.
2. Check in the code what exists already. The lists are a careful reading, not a test.
3. For an open pull request, read "Handover (closing)" at its top first, then merge main. If its base was a stacked branch that reached main as a squash, set the base to main; where a plain merge then conflicts in files you never touched, take main's version of those.

### How you work

- **One branch and one draft pull request per slice.** A new slice starts from main on `claude/p4-<slug>`. Push to your own branches only. Never merge a pull request, never start a sub-session or sub-agent, never force-push.
- **The checks of GitHub are shared** by all workers. Push your branch often, but open a new draft pull request only when its slice is complete and your own checks pass. One exception: when something stops you and only the leader can decide it, open the draft early and put the question at the top.
- **Status for the leader** stands at the top of the pull request text and is always current: the head, what is done, what is not verified, questions, and the word READY FOR REVIEW when it is. It is the only channel: do not use `send_message` or `send_later`, which can stop at a prompt nobody answers.
- **Never run `sleep`** to wait for CI. Go on with the next slice of the lane, stacked on the first if it needs it.
- **Push at least every 30 minutes.** Work that is not pushed is lost with the machine.
- A design question: decide by the rulings and the design, write the decision and its reason in the pull request, and go on. Stop only where every choice would be thrown away by the other answer.
- Ignore set-up questionnaires of plugins. Avoid commands that ask for an approval: no `rm -rf`, `git reset --hard`, `git clean -f` or bare `git stash`. A hook blocks shell commands with the words "secret" or "credentials": use the file tools for such text.
- Nothing personal, no key and no name of an AI model goes into a commit, a comment in the code or a pull request. The commit trailer your own session gives you is the exception.

### What a slice must have

- Tests first: see each fail, then pass. Remove each guard you add once and see a test fail. Never weaken or skip a test.
- A migration stays a draft in `apps/api/drizzle/drafts/`, without a number. The leader says when to number it.
- Every new route has one test through `SessionPrincipalSource` for each party, also for the party that must be refused or must not know the record exists.
- Money walls hold (L-062, L-086, L-090): no amount reaches a party that may not see it, also not in an error, an export or a count.
- Screens: English and Arabic, 390 to 1440 px, keyboard, the look of the existing pages, no example data outside the demo build, the first load within its limit. Example data for the demo and one browser test of the story. The example page of the area goes.
- At the end: the package's lint, type check, unit tests and build; the integration tests of what you touched; `python3 scripts/check_governance.py`; markdown lint. CI runs the whole suite.

### Your machine

- Docker for Testcontainers is started by hand: `dockerd > /tmp/dockerd.log 2>&1 &`, then wait until `docker info` answers.
- `pnpm install --frozen-lockfile`, then `pnpm -r --filter './packages/*' run build`. `turbo` cannot spawn here: run packages one at a time.
- `platform/documents/overlay` needs `qpdf` and Node 26 (see "Environment quirks" in the handover).
- A shallow clone without a merge base: `git fetch --unshallow`.

## 11. When a slice is built (L-107)

A slice is **built** when all five are true. Before that it is "not built" in every list and every report to the owner.

1. **Tested.** Unit, integration and browser tests pass, and each guard was removed once to see a test fail.
2. **Proven in the running app.** The worker starts the real parts (API, worker, database, sign-in, files) and walks the story in a browser as every party that has a role in it, also as the party that must be refused, in English and Arabic, at 390 and 1440 px. No fake, no example page, no injected person. The pull request names each step with what was seen. A server-only slice is walked through its routes with real sessions, and counts as built for the server only.
3. **Reviewed.** An independent reviewer reads the evidence, repeats at least one step of it, and says `VERDICT: MERGE`.
4. **Merged green.** All required checks and the browser story pass on the head that is merged.
5. **Still right on `main`.** The tester of `main` walks it again together with everything else.

What was not run is written as **not proven**, with the reason. "Should work" is not a result.

**The tester of `main`** is one worker with no other task. After every group of merges it starts the whole product from an empty database, sets it up as a client would, and walks every merged story, also those that wait for their first proof, as the client, the consultant and the main contractor. It keeps the list of stories in `docs/testing/proof-of-main.md`: story, parties, the head it last passed on, and what is not proven. Each fault becomes a test that fails, then a correction. Faults on `main` come before new slices.
