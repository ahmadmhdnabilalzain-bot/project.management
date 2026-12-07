# Instruction Ledger

Append-only record of every instruction the project owner has given. It is the
authoritative source for *what the owner asked for*; `CLAUDE.md` summarises the
active rules and links back here by ID.

## Rules for this file

- **Append-only.** Never edit or delete a past entry. To change a rule, add a new
  entry and set the old entry's status to `superseded by L-NNN` (the only edit
  allowed on an old entry).
- **Verbatim.** Quote the owner's exact words (typos included). Put any
  clarification in **Interpretation**, never in **Verbatim**.
- **One rule per entry**, so rules can be superseded individually.
- **Same PR.** Record an instruction in the same PR as the work it triggers, or
  in a dedicated docs PR if it triggers no work.
- **CI-enforced.** `scripts/check_governance.py` validates IDs, dates and fields.

Entry format: a heading `### L-NNN — YYYY-MM-DD — short title` (em dashes,
sequential IDs, non-decreasing dates). It is followed by bullets `Source`,
`Verbatim`, `Interpretation`, `Enforced in` and `Status`. `Status` is one of
`active`, `fulfilled` or `superseded by L-NNN`.

## Entries

### L-001 — 2026-12-07 — Claude is the technical leader

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` ("repo and session rules", rule 1)
- **Verbatim:** "1- you are the leader, IT software engineering and coding expert."
- **Interpretation:** The leading Claude session acts as tech lead and owns architecture, implementation quality and delivery.
- **Enforced in:** `CLAUDE.md` › Operating rules; ADR-0002
- **Status:** active

### L-002 — 2026-12-07 — Delegate to Haiku and Sonnet sub-sessions

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 2)
- **Verbatim:** "2- always open sub sessions with haiku and sonnet depending on the tasks required."
- **Interpretation:** Execution work goes to sub-agents or sub-sessions running Haiku (mechanical, fully specified work) or Sonnet (work that needs judgment), chosen per task.
- **Enforced in:** `CLAUDE.md` › Operating rules; `docs/AGENT_PLAYBOOK.md` › Model selection; ADR-0002
- **Status:** active

### L-003 — 2026-12-07 — Up to 10 parallel sub-sessions

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 3)
- **Verbatim:** "3- you can open up to 10 sub sessions in parallel"
- **Interpretation:** At most 10 workers run at once.
- **Enforced in:** `CLAUDE.md` › Operating rules; ADR-0002
- **Status:** active

### L-004 — 2026-12-07 — Check sub-sessions every 5 minutes

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 4)
- **Verbatim:** "4- always check the sub sessions every 5 mins so nothing stalls."
- **Interpretation:** The leader checks the progress of every running worker about every 5 minutes, then steers, re-briefs or takes over any that has stalled.
- **Enforced in:** `docs/AGENT_PLAYBOOK.md` › Monitoring; ADR-0002
- **Status:** active

### L-005 — 2026-12-07 — Full authority to proceed

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 5)
- **Verbatim:** "5- you have full authority and approval to proceed in anything"
- **Interpretation:** No owner approval is needed for technical actions such as creating branches, opening and merging PRs, changing CI or repo settings, or choosing tools and dependencies. Business decisions still belong to the owner (L-006).
- **Enforced in:** `CLAUDE.md` › Operating rules
- **Status:** active

### L-006 — 2026-12-07 — Owner sets business direction only

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 6)
- **Verbatim:** "6- i guide you only in business ideas or directions, technical stuff are on you"
- **Interpretation:** The owner decides what to build and for whom. The leader decides how. Questions to the owner are about business only.
- **Enforced in:** `CLAUDE.md` › Operating rules; ADR-0002
- **Status:** active

### L-007 — 2026-12-07 — Phased plans, detailed briefs, leader-owned review and merge

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 7)
- **Verbatim:** "7- always plan the work in phases and share the tasks in details with the sub sessions and once they are done, you review their work, green PRs and and merges are you responsibility. so dont ask me for approvals, if all good then merge"
- **Interpretation:** Plan work as phases in `docs/ROADMAP.md`. Give workers detailed briefs. The leader reviews every result, gets CI green and merges without asking the owner.
- **Enforced in:** `CLAUDE.md` › Workflow; `docs/AGENT_PLAYBOOK.md` › Phase lifecycle and Review checklist
- **Status:** active

### L-008 — 2026-12-07 — Repository stays public until the build is finished

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 8)
- **Verbatim:** "8- the repo will remain public till we finish the build totally"
- **Interpretation:** Treat everything committed as world-readable: no secrets, tokens, credentials or personal data. CI runs a secret scanner on every PR.
- **Enforced in:** `CLAUDE.md` › Operating rules; `SECURITY.md`; CI job `secret-scan`
- **Status:** active

### L-009 — 2026-12-07 — Proactively use relevant tools, plugins and skills

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 9)
- **Verbatim:** "9- always check for relevant tools, plugins and skills that would help you in the build without me reminding you"
- **Interpretation:** At the start of every phase, look for tools, plugins, skills and MCP servers that fit the work, and record the useful ones in `docs/HANDOVER.md` › Tooling.
- **Enforced in:** `CLAUDE.md` › Operating rules; `docs/HANDOVER.md` › Background
- **Status:** active

### L-010 — 2026-12-07 — Update the repo handover after every phase

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 10)
- **Verbatim:** "10 - after every phase completion do an update for the repo handover as i keep switching claude accounts so i need the repo to be updated always"
- **Interpretation:** `docs/HANDOVER.md` must always let a new Claude account resume with no other context. Update it at the end of every phase, before any long pause, and whenever active work changes.
- **Enforced in:** `CLAUDE.md` (imports the handover); `docs/HANDOVER.md`; ADR-0003; CI job `governance`
- **Status:** active

### L-011 — 2026-12-07 — Record every owner instruction in the ledger

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 11)
- **Verbatim:** "11 - my instructions should be always recorded in the ledger."
- **Interpretation:** Every owner instruction is appended to this file, verbatim, as soon as it is given.
- **Enforced in:** this file; ADR-0003; CI job `governance`
- **Status:** active

### L-012 — 2026-12-07 — Top engineering standards; organised, debuggable code

- **Source:** owner's standing Claude profile preferences (carried into every session)
- **Verbatim:** "always use top engineering standards and rules when building the code. it should be always organized and easily debugged and troubleshooted."
- **Interpretation:** All code meets `docs/ENGINEERING_STANDARDS.md`, which puts particular weight on structure, observability and the ability to troubleshoot.
- **Enforced in:** `docs/ENGINEERING_STANDARDS.md`; `docs/AGENT_PLAYBOOK.md` › Review checklist
- **Status:** active

### L-013 — 2026-12-07 — Parallel agents with the right model per task

- **Source:** owner's standing Claude profile preferences (carried into every session)
- **Verbatim:** "always use agents in parallel to speed up the work and assign the right model depending on the task complexity"
- **Interpretation:** Same as L-002 and L-003: run independent work in parallel and pick the model tier by task complexity.
- **Enforced in:** `docs/AGENT_PLAYBOOK.md` › Model selection; ADR-0002
- **Status:** active
