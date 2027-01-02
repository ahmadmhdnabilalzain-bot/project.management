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
- **Status:** superseded by L-029

### L-004 — 2026-12-07 — Check sub-sessions every 5 minutes

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (rule 4)
- **Verbatim:** "4- always check the sub sessions every 5 mins so nothing stalls."
- **Interpretation:** The leader checks the progress of every running worker about every 5 minutes, then steers, re-briefs or takes over any that has stalled.
- **Enforced in:** `docs/AGENT_PLAYBOOK.md` › Monitoring; ADR-0002
- **Status:** superseded by L-106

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

### L-014 — 2026-12-07 — Owner's UAE construction blueprint is the product scope

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, with attachment `uae-construction-pm-module-blueprint.md` (stored verbatim at `docs/product/source/uae-construction-pm-module-blueprint.md`)
- **Verbatim:** "these are all things that the app should do."
- **Interpretation:** Every capability in the 17-section blueprint is in scope for the product, delivered across phases. The blueprint is the baseline requirements source.
- **Enforced in:** `docs/product/VISION.md`; `docs/product/modules/`; `docs/ROADMAP.md`
- **Status:** active

### L-015 — 2026-12-07 — Add upgrades beyond the blueprint

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "also, you can add more stuff to it that would be upgrades."
- **Interpretation:** The leader may extend the scope with improvements beyond the blueprint. They are tracked as U-NN items in `docs/product/UPGRADES.md`.
- **Enforced in:** `docs/product/UPGRADES.md`
- **Status:** active

### L-016 — 2026-12-07 — The only tool a construction site needs; attachments everywhere

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "basically i want this app to be the only tool that any project construction site will ever need. so all attachments need to be there."
- **Interpretation:** The product aims to replace every other site tool (spreadsheets, WhatsApp groups, paper forms, separate document control). Every record in every module supports attachments (files, photos, drawings, video, voice notes) with versioning, preview and search.
- **Enforced in:** `docs/product/VISION.md` › Product principles; ADR-0007
- **Status:** active

### L-017 — 2026-12-07 — Future Anthropic-powered helper agent

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "and later will add an api from anthropic so that a helper agent can actually assist in the reading drawings, BOQs,,etc."
- **Interpretation:** A later phase adds a Claude-based assistant that reads drawings, BOQs and other documents. The architecture prepares for it now: the document pipeline stores text, page images and provenance, and an `ai` module is the only boundary to the model provider.
- **Enforced in:** ADR-0008; `docs/ROADMAP.md` › AI assistant phase
- **Status:** active

### L-018 — 2026-12-07 — Plan phases and start sub-sessions

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "so check the md file, add more upgrades and split the work into phases and start the sub sessions"
- **Interpretation:** Review the blueprint, add upgrades, re-plan the roadmap into phases and dispatch parallel worker sessions.
- **Enforced in:** `docs/ROADMAP.md`; `docs/HANDOVER.md` › Active work
- **Status:** fulfilled

### L-019 — 2026-12-07 — First release targets main contractors

- **Source:** owner's answer to a structured question from the leader ("Which customer type should the first usable release (R1) target?")
- **Verbatim:** "Main contractors (Recommended)"
- **Interpretation:** Release 1 workflows were to be designed around main and EPC contractors.
- **Enforced in:** `docs/product/VISION.md` › Release strategy
- **Status:** superseded by L-023

### L-020 — 2026-12-07 — Business model is multi-tenant SaaS

- **Source:** owner's answer to a structured question from the leader ("What is the business model?")
- **Verbatim:** "Multi-tenant SaaS (Recommended)"
- **Interpretation:** One cloud platform hosted in the UAE and sold by subscription to many companies, with strict per-company data isolation.
- **Enforced in:** ADR-0005; `docs/product/VISION.md`
- **Status:** superseded by L-059

### L-021 — 2026-12-07 — Code stays proprietary

- **Source:** owner's answer to a structured question from the leader ("Should the code stay proprietary?")
- **Verbatim:** "Proprietary (Recommended)"
- **Interpretation:** No open-source licence. All rights are reserved even while the repo is public (L-008). The README states this.
- **Enforced in:** `README.md` › Licence
- **Status:** active

### L-022 — 2026-12-07 — Approval to commit Phase 0 past the faulty plugin hook

- **Source:** owner's answer to a structured question from the leader. A plugin hook regex blocked any command containing a certain keyword, which appeared in the commit message.
- **Verbatim:** "Yes, commit it (Recommended)"
- **Interpretation:** A one-time approval to commit Phase 0 with a message that avoids the trigger word. No sensitive files were staged.
- **Enforced in:** commit `7e3a1e3` (PR #1)
- **Status:** fulfilled

### L-023 — 2026-12-07 — Developers and consultants are first-class users from release 1

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (follow-up to L-019)
- **Verbatim:** "not only main contractors will use. even developers and consultants can approve, reject and monitor stuff."
- **Interpretation:** Release 1 serves three parties on the same project: main contractors (who execute and submit), consultants/PMC (who review, approve or reject, and certify) and developers/clients (who approve, monitor and receive dashboards). Approval workflows, permissions and dashboards are designed for all three from the start. Subcontractors join as invited participants.
- **Enforced in:** `docs/product/VISION.md` › Release strategy; ADR-0005; module specs
- **Status:** active

### L-024 — 2026-12-07 — Weekly site meetings are in scope

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "even weekly site meetings need to be included"
- **Interpretation:** A meetings module covers scheduling, agenda, attendance, minutes (MoM) and action items that link to records (RFIs, NCRs, submittals) and are tracked until closed. Minutes are distributed and acknowledged. It is part of release 1.
- **Enforced in:** `docs/product/UPGRADES.md`; module spec `docs/product/modules/03-planning-progress-and-meetings.md`
- **Status:** active

### L-025 — 2026-12-07 — Live site progress report to the government standard

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "along with a live site progress report as per the governmental standard"
- **Interpretation:** A continuously updated progress report (physical % complete, S-curves, manpower, photos, milestones, delays) whose output matches the applicable UAE government and authority formats. Examples include consultant-certified progress reports for RERA/DLD escrow in Dubai, and municipality or DMT requirements in Abu Dhabi. The exact standards are to be verified in the field-operations spec, and the owner may supply a template. It is part of release 1.
- **Enforced in:** module spec `docs/product/modules/03-planning-progress-and-meetings.md`; `docs/product/VISION.md`
- **Status:** active

### L-026 — 2026-12-07 — Role- and context-based access for everyone on site except labourers

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "whoever is in the site except labours should have access depending on his role and logical access in terms of what he sees or act on"
- **Interpretation:** Every site person except labourers is a user: site and project staff of all parties (engineers, foremen, supervisors, QA/QC, HSE, surveyors, storekeepers, timekeepers, document controllers, consultants' inspectors, developer reps). **Actions** are granted by role (RBAC). **Visibility and actionable scope** are narrowed by logical context (ABAC): project membership, organisation, discipline or trade, location (zone, building, floor), record ownership, workflow state and field sensitivity (for example, wages are hidden from site engineers). Labourers are not users: they are managed records (profile, documents, attendance, certifications) and may interact only through kiosk, QR or biometric touchpoints without a login. Least privilege and deny by default.
- **Enforced in:** ADR-0005; module spec `docs/product/modules/01-platform-core.md` › permissions
- **Status:** active

### L-027 — 2026-12-07 — No government template; research it online with the owner's local browsing session

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (reply to the open owner action in the handover)
- **Verbatim:** "i dont have the government process. you have to find that info online. i have a local session that i can send him to browse for you. give me a prompt to paste there. it can also do the github setting things."
- **Interpretation:** The owner has no government progress-report template. The leader owns finding the official UAE requirements online (L-025). The owner runs a local Claude session with a real browser and admin access to the repository. The leader briefs it with a worker prompt to (a) research official government sources that cloud sessions cannot reach and deliver the findings as a PR, and (b) apply repository settings the cloud proxy refuses (branch protection, merge settings, security features, deleting merged branches).
- **Enforced in:** `docs/HANDOVER.md` › Assessment and Background; research PR `docs/product/research/government-progress-reporting.md`
- **Status:** active

### L-028 — 2026-12-07 — The local session drives the browser itself; the owner never browses

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (reply to the L-027 local-session brief)
- **Verbatim:** "i think you should instruct the local session to drive the browser and do the tasks so its easier. mention that clearly. that is the only reason we are running that local sesion. cause i dont wanna use the browser my self"
- **Interpretation:** Every brief to the owner's local session states, as its first rule, that the session itself operates the browser (through its browser-automation tool) and the terminal (`gh`) end to end. It never asks the owner to open a page, click, copy or paste. The only allowed owner touchpoint is a GitHub password or 2FA re-confirmation. A CAPTCHA, login wall or UAE PASS prompt is skipped and reported, never handed to the owner.
- **Enforced in:** `docs/HANDOVER.md` › Background (tooling); the local-session brief and its addendum
- **Status:** active

### L-029 — 2026-12-07 — Up to 20 parallel sub-sessions

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "you can change sub sessions limit to 20. we wanna finish quicker"
- **Interpretation:** At most 20 workers run at once, counting in-process agents and remote sub-sessions together. This replaces the cap of 10 in L-003. The goal is speed, so the leader fills the extra capacity with independent tasks that have disjoint file ownership, and scales review the same way with parallel reviewer agents. The 5-minute checks (L-004) still apply.
- **Enforced in:** `CLAUDE.md` › Operating rules; ADR-0002; `docs/AGENT_PLAYBOOK.md`
- **Status:** superseded by L-105

### L-030 — 2026-12-07 — Government entities are likely clients

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question 3a)
- **Verbatim:** "it could be a governmental client such as RTA, DEWA,,,ETC."
- **Interpretation:** Plan for UAE government and semi-government clients (for example RTA and DEWA) from the pilot onwards. Their information-security, cloud, data-classification, residency, language and accessibility rules (Dubai, Abu Dhabi and federal) become product and hosting requirements. The leader researches them from official sources and turns verified rules into spec, ADR and threat-model changes. Legal readings go to counsel.
- **Enforced in:** `docs/security/government-compliance.md` (in progress); ADR-0012 (in progress); `docs/HANDOVER.md` › Assessment
- **Status:** active

### L-031 — 2026-12-07 — No single cloud: demos on Render and Neon, production hosting per client

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner questions 3b and 3c, two lines of one message)
- **Verbatim:** "why only aws? there are many options in UAE for hosting." / "we will use render and neon for demos. once a client signs, then they will have the hosting."
- **Interpretation:** The platform must not depend on one cloud provider. Demos run on Render (application services) and Neon (PostgreSQL) with synthetic data only, because neither hosts in the UAE. When a client signs, it gets a dedicated production deployment in the UAE on the hosting chosen for that client (a UAE cloud region, a local sovereign cloud or the client's own data centre). The code depends only on portable interfaces (containers, PostgreSQL with RLS, S3-compatible storage, OIDC, a Redis-protocol store, SMTP, a key-management port). The AWS design in ADR-0009 stays as one reference target. Who provides and pays for each client's hosting is an open business question.
- **Enforced in:** ADR-0012 (in progress, supersedes ADR-0009's provider choice); `docs/deployment/demo-render-neon.md` (in progress); `docs/ROADMAP.md` › Phase 2
- **Status:** superseded by L-055

### L-032 — 2026-12-07 — Labourers report hazards through their foreman

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question 3d)
- **Verbatim:** "yea usually for every group of labours there are foreman"
- **Interpretation:** Every group of labourers has a foreman, who is a user. Labourers do not report hazards or incidents from a kiosk or QR code. They tell their foreman, who raises the observation or incident for the crew. Kiosk touchpoints stay limited to acknowledgements and attendance (ADR-0010).
- **Enforced in:** ADR-0010 (amended 2026-12-07); `docs/security/threat-model.md`; spec 04 (spec-edit pass)
- **Status:** active

### L-033 — 2026-12-07 — Drawings opened from a QR code show only to authorised roles

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question 3f)
- **Verbatim:** "yea drawings will open as they are but for the right roles who have the authority in real life scenarios."
- **Interpretation:** There is no anonymous drawing-status page. Scanning a printed drawing's QR code requires sign-in. The drawing, with its current or superseded status, opens only for users whose role and project access give them that authority on a real site. Every other QR target also shows only a sign-in prompt to anonymous users.
- **Enforced in:** ADR-0010 D2 (amended 2026-12-07); `docs/security/threat-model.md` A-1, T-22, D-11; specs 01 and 02 (spec-edit pass)
- **Status:** active

### L-034 — 2026-12-07 — Rush: keep the parallel capacity full

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "why only one sub session is running. i said we are on a rush"
- **Interpretation:** Speed is the priority. The leader keeps the worker capacity of L-029 (up to 20) full with independent tasks at all times, dispatches the next wave as soon as a worker finishes, and reviews in parallel. When the cloud platform refuses to start more remote sessions, the leader fills the remaining capacity with in-process workers in separate git worktrees.
- **Enforced in:** `docs/HANDOVER.md` › Background and Active work; `docs/AGENT_PLAYBOOK.md`
- **Status:** active

### L-035 — 2026-12-07 — More sub-sessions

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (two messages)
- **Verbatim:** "you wanna add more sub sessions?" / "why very few sub sessions running?"
- **Interpretation:** The owner sees too few worker sessions running. The leader must open more remote sub-sessions in parallel, within L-029, and explain any limit that stops it.
- **Enforced in:** `docs/HANDOVER.md` › Active work
- **Status:** active

### L-036 — 2026-12-07 — Run more sub-sessions in parallel

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "run more sub sessions in parallel. this is so slow this way"
- **Interpretation:** Same direction as L-034 and L-035: speed comes from parallel remote sub-sessions, not one at a time.
- **Enforced in:** `docs/HANDOVER.md` › Active work
- **Status:** active

### L-037 — 2026-12-07 — Open 10 to 20 sub-sessions at once

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "when i am saying run more sub sessions in parallel, i mean open 10-20 not just one additional"
- **Interpretation:** The leader keeps 10 to 20 remote sub-sessions open at the same time. In-process agent workers are extra, not part of that count. This clarifies L-029 and L-034. When the cloud platform refuses to start a session, the session stays pending and the leader messages it again as soon as capacity frees. It is never re-created. The leader archives sessions whose PRs have merged, to free capacity.
- **Enforced in:** `docs/HANDOVER.md` › Background and Active work
- **Status:** active

### L-038 — 2026-12-07 — Every project party has its own dashboard; financials separated

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one message; Markdown list markers adapted, words unchanged)
- **Verbatim:** the owner's message, quoted in full:

  > there are things to consider also in this app.
  > when someone opens the app which will be project based (each project is different set of accounts). all the below need to have their own dashboard depending on what is related to them. and financial matters, they are separated of course.
  >
  > 1\. Client & Financial Tier
  >
  > - Developer / Client (Employer): The entity funding and owning the project (e.g., Emaar, Aldar, or a private investor).
  > - Project Management Consultant (PMC): Hired by the client to act as their representative, overseeing budgets, schedules, and managing both the Lead Consultant and Main Contractor (e.g., Turner, Mace, Hill International).
  > - Cost Consultant / Quantity Surveyor (PQS): An independent firm appointed by the client (e.g., Rider Levett Bucknall, Faithful+Gould) to verify valuations, Interim Payment Certificates (IPCs), and variation orders.
  > - Escrow Account Trustee / Bank: In UAE off-plan developments, a RERA-approved bank monitors construction milestones before releasing buyer funds to the developer/contractor.
  >
  > 2\. Design & Specialist Engineering Tier
  > In the UAE, the "Main Consultant" is usually the Lead Design Consultant or Engineer of Record (EoR) legally registered with the local municipality. They coordinate several sub-consultants:
  >
  > - Structural & Geotechnical Consultants: Handle soil investigation, shoring, piling, and structural framing.
  > - Specialist Sub-Consultants: Dedicated firms for Facade Engineering, Acoustic Design, Vertical Transportation (Elevators), Fire & Life Safety (FLS) (critical for Civil Defense approvals), Sustainability/Green Building (Al Sa'fat / Estidama), and BIM Managers.
  > - Supervision Consultant: Sometimes the design consultant stays on for site supervision; other times, a separate firm is hired solely to inspect site works and sign off on WIRs (Work Inspection Requests).
  >
  > 3\. Execution & Supply Chain Tier
  >
  > - Enabling Works Contractor: Often appointed before the Main Contractor to handle demolition, excavation, shoring, and piling so the site is ready when the main contract is awarded.
  > - Nominated Subcontractors (NSCs): Specialist subcontractors chosen directly by the Client (common in the UAE for HVAC chillers, elevators, BMS, or high-end joinery) but legally managed under the Main Contractor.
  > - Domestic Subcontractors: Subcontractors hired directly by the Main Contractor (e.g., waterproofing, tiling, painting, aluminum & glass).
  > - Suppliers & Vendors: Manufacturers and traders supplying bulk materials (ready-mix concrete, rebar, tiles) or long-lead equipment (generators, switchgear).
  > - Manpower Supply Agencies: Licensed labor supply companies providing temporary skilled/unskilled workers during peak construction phases.
  >
  > 4\. Inspection, Testing & Regulatory Tier
  > In the UAE, independent verification is legally mandatory before closing out work:
  >
  > - Third-Party Testing Laboratories: Municipality-accredited labs (e.g., Wimpey, TUV, SGS) hired to test concrete cubes, soil compaction, steel tensile strength, and water quality.
  > - Third-Party Inspection Agencies (TPI): Certify heavy lifting equipment (tower cranes, hoists) and operator licenses before they can operate on site.
  > - Independent Commissioning Agent (CxA): Required for green building certifications (LEED/Estidama/Al Sa'fat) to verify that MEP systems perform as designed.
  > - Government Authorities & Utilities: The municipal bodies (DM, DMT, Trakhees), Civil Defense (DCD/ADCD), and utility providers (DEWA, ADDC, Etisalat/du) that issue permits and final completion certificates.
  > - Facilities Management (FM) Operator: Brought in during the final months (testing & commissioning) to take over building operations and manage the Defects Liability Period (DLP).

- **Interpretation:**
  - Every party on a UAE project is represented on the platform.
  - A project has its own set of participating organisations and user accounts. A project is hosted by one tenant, and other organisations join it as participants (ADR-0005).
  - The party type belongs to the organisation's appointment on that project (`participant`), so the same company can hold different roles on different projects.
  - Party types are grouped into party classes that carry the permission ceiling. A type can only narrow its class's ceiling.
  - On opening the app, the user picks a project and lands on the dashboard for their organisation's party type on that project. It shows only what relates to them.
  - Commercial data is separated by contract: only the contracting parties and the contract's certifiers see it. Each organisation's internal finance stays private, and every project is separate.
  - Release staging per party is open owner question h.
- **Enforced in:**
  - in progress, PR by session `session_01VEtrwnoHdUL2YgHqpwwyom`: `docs/product/PARTIES.md`, spec 01 party classes and appointments, and ADR-0005 Amendment 2 (contract-scoped commercial visibility);
  - `docs/ROADMAP.md` › Phase 1.
- **Status:** active

### L-039 — 2026-12-07 — Subcontract money hidden, subcontractor delays visible

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** "the reason their financials are not connected is because simply a consultant shouldnt now how much margin is the main contractor making from the sub contractors. however, if there is a delay from sub contractor on site, the consultant should be aware of it along with the client"
- **Interpretation:** The contract chain hides money, not site status.
  - The following are visible only to that subcontract's parties and its contract roles: prices, rates, contract sums, payment applications, certified amounts and anything from which the main contractor's margin on a subcontract can be derived. That includes derived totals in dashboards, reports, exports, search and notifications.
  - Subcontractor delays and other site status remain visible to the main contractor, the consultants and the client under their normal permissions. Site status covers programme, delay events, daily reports, manpower, quality and HSE events.
  - A record that carries both time and money is split: the time part is project-visible, and the cost part is contract-scoped.
- **Enforced in:** in progress, the PR of L-038: ADR-0005 Amendment 2 and the visibility matrix in `docs/product/PARTIES.md`
- **Status:** active

### L-040 — 2026-12-07 — Authorities never log in; the main contractor uploads their documents

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one message with an attached image, transcribed below)
- **Verbatim:** "for the authorities, the main contractor is responsible for the documents upload since the government wont simply use an app that is not approved by them. however, we added that section because its required for the project and its matters in the handover"

  The attached image, "Summary Hierarchy for Software Permissions":

  | Tier | Entities | Primary System Interaction |
  | --- | --- | --- |
  | Ownership | Client, PMC, Cost Consultant (PQS), Escrow Bank | Approves budgets, IPCs, variations, and high-level milestones |
  | Consultancy | Lead Consultant, Architect, Structural, MEP, Specialists | Reviews drawings, MAS, RFIs, WIRs, NCRs; issues Engineer's Instructions |
  | Execution | Enabling Contractor, Main Contractor, MEP, NSCs, Subcontractors | Submits schedules, WIRs, material requests, manpower logs, IPC claims |
  | Verification | 3rd-Party Labs, TPI Agencies, Authorities (DM/DCD/DEWA) | Uploads test certificates, inspection tags, permits, and NOCs |

- **Interpretation:**
  - Government authorities and utilities are record-only parties. They never log in.
  - The main contractor's users upload and maintain the authority records: permits, NOCs, inspection results and completion certificates. Each record names the issuing authority.
  - Authority certificates are handover prerequisites: the handover dossier tracks each required certificate until it is uploaded or waived with a reason.
  - Every party type carries one of the owner's four permission tiers: Ownership, Consultancy, Execution, Verification. PMC and PQS sit in the Ownership tier and act for the client.
  - Testing laboratories and TPI agencies log in to upload their certificates.
  - Whether the escrow bank logs in is still open owner question i.
- **Enforced in:** in progress, the PR of L-038: `docs/product/PARTIES.md`, spec 01, and the spec 04 handover change in its impact list
- **Status:** active

### L-041 — 2026-12-07 — Everything on the project lives in the app; demo persona entry; review chain; AI hints; chat; client oversight

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > Yeah, so basically, when someone enters to the app, the project name will be there. I mean, it will be, let's say, we'll say enter the project name because till now we don't have a client. I mean, still to sell the system to, but it will be good for the demo. So you enter the project name and then enter. Once you enter, you will see uh, like buttons to select. What are you, like a client, main contractor, subcontractor, whatever? So it goes like one after one. So once you reach, like let's say you clicked as a subcontractor, a list of different subcontractors will show, and then you will press on that, and then it will open. Then you will select your role. This is for the for again so that we can demonstrate it to clients, so I can sell the system. So you will select the role. Let's say he said project manager from the subcontractor side for, let's say, security and CCTV. So he will enter inside, and then once he's in, and since he is in high position, then supposedly it will show all the stuff related. So all the related documents to him in terms of the drawings, the specifications, the stuff like that, the task, that like the progress report for him also. Where is he now? Where did he reach? What is pending? The inventory and the site. Did the material arrive or not? If there are notes related to him from the weekly meeting, if there is, let's say, an issue related to the main contractor on site, like let's say something in the ceiling that because of it he's not able to fix his system. So everything, like literally everything related to the project, you need to help me with that. I cannot label every single case scenario, but you have to assume that the target of this app is that literally everything related to the project will be there. So there's no need for someone to check his email. There's no need for someone to call another department or call his office or anything. Every little thing will be included in the project. Approvals will be on the app. Approvals when it comes, into, for example, a subcontractor submitted a drawing, then they can even stamp it there. We should have that option. Then once it's, let's say, submitted with the stamp, then the main contractor will see it. If he approves it, then it goes to the consultants. He checks the drawing. He can put notes in the system about the drawing. Like let's say he had comments, like that's approved with comments or rejected or whatever. So if he says approved with comments, those comments automatically are assigned in that contractor handling those drawings. So he cannot resubmit again unless he checklist that all those has been sorted with the justification. So the drawings will be submitted again after he does the revision. And it would be really useful if the AI that we're going to be integrating, I think we will use Fable 5.2 for that. It will look at those drawings as well and give hints. I don't want it to give the whole comments list or whatever, but it can give hints to whoever is uploading or reviewing or whatever. Maybe there's a mistake somewhere that the guy didn't notice, so it will help him in that. And when it comes to also inspection reports or whatever, every booked meeting, inspection, whatever, it's all in the system, and it will show to whoever is related to that exact inspection. And there should be chat within the app itself. So a contractor can text the consultant, a consultant can text the client. Well, the client won't be on site all the time, but that's why it's a cloud thing. So he can be in the office and then he checks what's going on the site. So the app should be more than enough for him to understand what's going on site, what issues are there, what's happening, the progress, how long still for the handover, are they following the timeline. Of course, all the stuff that will be assigned in the beginning of the project should be already injected, and they are monitored and checked, and the system should mention when there's a delay or something. And it's not only about the drawings. There are many BOQs, there are many specifications. Everything is dealt in the same way. So you have an idea about what's going on and what is needed. What you will need to do is upgrade it to the max so it covers all the points. Because as I told you, I can't mention them one by one.

- **Interpretation:**
  - **Goal of the product.** Everything about a project lives in the platform, so nobody needs email, phone calls or a visit to another office for project matters (strengthens L-014 and L-016). The leader fills the gaps the owner cannot list, through a gap analysis of specs 01–07 recorded as new upgrades.
  - **Demo entry, for selling.** On the demo deployment only (`DEPLOYMENT_PROFILE=demo`), a visitor types a project name, picks a party (client, main contractor, subcontractor and so on), picks a company from that party's list, picks a role, and enters as a seeded synthetic persona. The server refuses this flow in every other profile. Production uses real sign-in and the project picker (L-038).
  - **Role dashboard.** After entry, the person sees everything related to them on that project: drawings, specifications and other documents; their tasks; their progress against the plan and what is pending; material deliveries and site inventory for their scope; weekly-meeting notes and actions for them; inspections and meetings they are part of; and blocking issues between parties (for example a ceiling not ready that stops a subcontractor's CCTV install). It follows the dashboard engine of L-038 and the visibility rules of L-039.
  - **Submittal review chain.** The submitter (for example a subcontractor) uploads a drawing with its company stamp. The main contractor reviews it, then the consultant. Reviewers mark up the drawing and add notes, and the consultant returns a review code (approved, approved with comments, rejected and the like). Each comment becomes an action assigned to the submitting contractor. The next revision cannot be submitted until every action is closed with a justification. The same engine handles drawings, specifications, BOQs and material submittals.
  - **AI hints.** An AI model (the owner proposes Claude Fable 5.2) reads submitted drawings and gives short hints to the uploader and the reviewers about possible mistakes. It never writes the review and never decides. Where drawings are processed is a residency question (owner question k).
  - **Inspections and meetings** are in the system and shown to the people involved in each one.
  - **In-app chat.** A contractor can message the consultant, and the consultant can message the client. Who may message whom is owner question j.
  - **Client remote oversight.** The client sees from the office what is happening on site: issues, progress, time left to handover and whether the programme is on track. The baseline programme and milestones are loaded at project start, and the system flags delays.
- **Enforced in:** in progress: the L-041 gap analysis (new upgrades U-38 onwards), the demo persona entry design, ADR-0020 (in-app chat), the ADR-0008 amendment (AI review hints), and addenda to the document control, signatures, dashboards, meetings, quality and progress-report design sessions. See `docs/HANDOVER.md` › Active work and `docs/ROADMAP.md`.
- **Status:** active

### L-042 — 2026-12-07 — Scope ends at handover: no rentals, no residents, no facility management

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question e, occupant defect reporting)
- **Verbatim:** "residents? what do you mean? this app is for the period projects starting till handover. doesnt cover rentals. we dont do facility management"
- **Interpretation:** The platform covers a construction project from its start to handover. It has no features for residents, tenants, buyers or rentals, and no facility-management features. Occupant defect reporting by unit QR is out of scope, so the unit QR and every "pending owner decision (occupant defect reporting)" item are removed from the specs and ADR-0010. The FM operator from L-038 is at most a named recipient of handover documents (O&M manuals, as-built drawings, training records), not a user with FM features. Whether the close-out after the taking-over certificate stays in scope (defects the contractor fixes during the defects liability period, the final account, the last retention release and the performance-bond return, all listed in the owner's blueprint §15.4) is asked as a follow-up question.
- **Enforced in:** in progress: the spec 01, 02 and 04 and ADR-0010 edits that drop the unit QR and occupant items; `docs/HANDOVER.md` › owner questions (e closed, l opened).
- **Status:** active

### L-043 — 2026-12-07 — The host of a project is the consultant or the project owner

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question g, hosting per client)
- **Verbatim:** "the host will be either the consultant or the owner of the project"
- **Interpretation:** The organisation that hosts a project on the platform, and in whose tenant and client deployment the project lives, is either the consultant (including a PMC) or the project owner (the developer or client). Contractors, subcontractors, suppliers and the other parties take part as guests on the host's project and never host one. Tenant onboarding and host administration accept only a developer-side or consultant-side organisation as the host. Who runs the servers day to day (the host's own IT or us on the host's behalf) is not settled by this answer and is asked as a follow-up, because a host that runs the database itself could technically read the subcontract money that L-039 hides from it.
- **Enforced in:** in progress: the tenant onboarding and host admin design; ADR-0005 (host tenant); ADR-0012 (client production); `docs/HANDOVER.md` › owner questions (g narrowed).
- **Status:** active

### L-044 — 2026-12-07 — Derive the parties from how UAE construction projects run, for every project type

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (answer to handover owner question h, which parties come in R1)
- **Verbatim:** "for the parties you need to know the progress in UAE for construction of any of project (residential, industrial, commercial)"
- **Interpretation:** The owner does not list the parties. The leader derives them from how a construction project progresses in the UAE, from start to handover, for residential, industrial and commercial projects: the stages, the approvals in each emirate, who takes part at each stage and what passes between them. The party catalogue (PARTIES.md, L-038 to L-040) and the R1 party scope follow from that research. Question h is now the leader's to settle and is no longer an owner question.
- **Enforced in:** in progress: research `docs/product/research/uae-project-lifecycle.md`; then the party catalogue v2 (PR #62) and the R1 scope sign-off.
- **Status:** active

### L-045 — 2026-12-07 — Who buys the app, how UAE projects run, and what the owner's dashboard shows

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > Okay, so I think you got it right in few places, and few places are wrong. So, who basically hosts the project or own the not the project? Who owned the app itself? Like, who will be my customer and he will buy from me this app? It could be the consultant, or the owner, or a developer. If it's, I mean, because developer and owner, they are the same thing basically. It's basically who is actually investing to build this project. And the sequence in the UAE is basically this way. When there's someone who is an investor and he has money, whether it was a developer or a regular owner, just a normal man who want to build, he will hire a consultant. A consultant will hear the owner idea, what is the project needed, where is the location, and accordingly they will do the design, specifications, the tender documents, everything related. And after that, what happens usually? They test the soil and do a report, whatever, and get the approvals from the municipality, from electricity and water authorities, depending on which emirate it is. Like all the governmental procedure, which you need to know exactly because all those need to be mandatory fields that are attached as documents and they are referenced properly in the system. Because eventually, what we need is that when the first of all, we need to know the progress. Like, who cares about the progress always the most? Basically, who is investing money in this project? That's why I'm assuming that they might be interested in buying my app. So they want to know always the progress, what's happening, because the consultant will give him promises about the handover when it will be done. And accordingly, once that handover is set, then everything need to follow. This handover date wasn't just randomly made. The consultant will usually give the proposal based on what's going to happen every week from the first time the project is starting till the handover, what's going to happen every week. So there's a timeline that they follow on site. The consultants are usually two. One is holding the architecture, and one is handling the other stuff, which are basically main consultant. And sometimes, if it's a big consultancy company, it will be having the capability to handle MEP and main stuff. And in some cases, the client will prefer, like the owner of the project, whatever, will prefer to give it into two different consultancy. What happens after? They issue the files in tender, the specifications, the drawing of the project, whatever. So they start quoting it in the market. That's where main contractors start quoting. Once they quote and they win the project, so they will be assigned. After the main contract, sometimes the main contractor is a very big company and they handle both sides, the MEP and main. Sometimes the project is big or whatever. It will be two sides, main contractor and MEP contractor. Now, main contractor, there are many things that belongs to him, and they usually hire subcontractor for every related matter. So that's one thing. For the MEP, again, he will hire subcontractors under him, some for the fire safety, fire pumps, whatever, some for the security and CCTV, some for the, let's say, electrical boards, some for the, and you also have the contractors for the plumbing and other stuff. I don't remember what they are called. You have subcontractors as HVAC. So there are many things. So all those are categories as well. And under those, under every contractor, there are engineers. So you have a project manager, then project engineer, then site surveyor, whatever roles that will be there. So what you're going to do is basically check what is the structure. Let's assume a scenario of a G+10. You need to actually make your study and know what is the structure of positions needed. And you will assume that always MEP consultant, main consultant, main contractor, subcontractor, MEP contractor, main contractor, and then subcontractors, define them by their systems. Like, do a case study for you to understand what is needed for a G+10, what goes as positions for every entity there. And after that comes, just after those engineers comes the foremans and the laborers. That's it. Now, every entity has its own document controller. Every entity has its own financial stuff. And we need to give them that facility. So they need to be able to manage that project from the app, whoever is the entity, because what will happen if an owner or a client, developer, whatever, bought this app from me, he will definitely enforce it on site. It will become like the portal on site that everyone need to use it. So everything will be updated there. Accordingly, we have to give them what is needed. We cannot ignore some of the requirements. So that's why you need to do the case study. And whatever comes after, in terms of municipality checks, health and safety checks, and the civil defense, any authority that does checks, they will have their dates for the inspection. Their reports need to be uploaded on the system so that everyone is aware of the comments, the client is aware, everyone is aware. So it's like a loop. Everything is connected. Now, the developer or the owner of the project, what he cares about, let's say it's his dashboard, what he's willing to see. First of all, he would see the site progress, where they are in compared to the handover. It can be shown like a small chart or something that looks visually nice. And then he want to see also the current issues on site, what's happening. Are there delays from, if there are delays, it's from who? What happened in the last minutes of the last weekly meeting on site? Because every site has a weekly meeting where they do progress report. So he needs to know what's going on there. He want to know if there is something in the specification, let's say, that got deviated, or any deviation from the specification he should be aware of, because basically he paid the consultant the money, which he then started paying for the contractor based on it, was purely on the specifications and drawings, BOQs, everything. So deviation is definitely something that he will consider. Also, when there is a variation. So let's say there was, it was raining heavily, and then there was, the work on site was on hold, then there's a delay. Sometimes consultants and contractors, they start quoting variations for any reason. Again, you will notice that when you do the study. And I don't need a study in any country. No, it has to be in UAE. So you need to find a reliable source. You can scrap in the internet or browse wherever. Yeah. And also the client want to see what happened in the inspections. And so, he can also approve or disapprove stuff when it's needed from him, because usually the consultant is responsible, so he's the one who signs. Unless there's a variation, whatever, sometimes it gets raised to the client. Now, consultants, what do they care about also? When contractors are doing drawing, the consultant will have his, I told you from the beginning, they do the tender drawings. So once those tenders are proceeded and they are the final drawing, then the contractors started quoting based on them. And then when the contractor is submitting a drawing, whether it was directly from him or throught a subcontractor then eventually those have to be submitted and consultants either reject or approve or approve with comments cause they usually compare it with the approved drawings already that got stamped from authorities at the beginning of the project. the same applies for specifications, submittals,,,etc. literally every single that is needed need to be available on the system and tracked with approvals and comments and notes.

- **Interpretation:**
  - **Customer and host.** The customer, and the host of a project, is whoever invests in it (an owner and a developer are one party type) or a consultant. This confirms L-043.
  - **How a UAE project runs.** The consultant turns the owner's brief into the design, specifications and tender documents. The soil is investigated. Approvals are obtained from the authorities of the emirate (municipality, electricity and water, civil defence and others). Each approval is a mandatory, referenced record with its documents attached. Main contractors then quote; the winner is appointed, and the owner sometimes appoints a separate MEP contractor directly. Each contractor hires subcontractors by system (fire, CCTV, HVAC, plumbing, electrical boards and so on). Under them come engineers, then foremen and labourers.
  - **Consultants.** There are usually two, a main (architecture and structure) consultant and an MEP consultant, or one firm that does both.
  - **Every entity runs its own side.** Each organisation has its own document controller and finance staff and manages its part of the project in the platform. A host that buys the platform enforces it on site as the portal everyone uses.
  - **Authority inspections.** Municipality, civil defence, health and safety and other authority inspections have dates. Their reports are uploaded, and the comments are visible to everyone on the project, including the client.
  - **Owner dashboard.** Progress against the handover date as a visual chart; current issues; delays and who caused them; the latest weekly meeting minutes; specification deviations; variations (for example after heavy rain); inspection results; and the items raised to the owner for approval or rejection.
  - **Programme.** The consultant's plan and the contract fix the handover date. The contractor submits the week-by-week baseline programme and the consultant reviews it. The handover date moves only through an approved extension of time or variation (research below).
  - **Review against the approved design.** A contractor's drawing, submitted directly or by a subcontractor through the main contractor, is reviewed by the consultant against the authority-stamped approved drawings: approved, approved with comments or rejected. The same applies to specifications and submittals. Everything is tracked with approvals, comments and notes.
  - **Leader decisions.** Variations, specification deviations and extension-of-time records move to R1 (their valuation into payment certificates stays R2). The G+10 case study of positions per entity is done.
- **Enforced in:** research `docs/product/research/uae-g10-project-organisation.md`, `uae-approvals-and-inspections.md` and `uae-owner-oversight-variations-delays.md`; in progress: the party catalogue v3, the variations design, and follow-ups to specs 02 to 05 and the dashboards design. See `docs/HANDOVER.md` › Active work.
- **Status:** active

### L-046 — 2026-12-07 — Staff documents with expiry alerts, a share-with-PRO hand-off and a project organisation chart

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > And by the way, another thing that you should consider that is important for every party that is inside this app, it has staff, yeah? So all those staff, whether they are laborers or engineers, whatever, their documents need to be there. Not for everyone to see, but their documents need to be there. Eventually, when there is an actual project, we'll definitely customize and do the data migration, whatever. But I mean, for the sake of the app now to be running as a demo even, you need to consider that, because all staff in terms of their visas, their labor cards, any certification required, whatever, like for the health and safety manager, there's definitely a certificate that should be there, whatever. I mean, I honestly, I'm not an expert with every single field, and you can do a research to know what is missing still. But this app also should help these guys to know for every party, like, oh, I have a labor whose ID is expiring or whatever, and they can act accordingly. I mean, they can at least directly, for example, send it to their company head office for them to process. So there will be a button where they like share with PRO, which will be later on linked to the email of the person in their company or whatever. Yeah, and there will be a chart basically that labels every important position on site. So who is the owner of this project? Who is the name of the consultant company? Who is the person from every department? Like a chart showing every important person in the project.

- **Interpretation:**
  - **Staff documents for every party.** Every organisation's staff, from labourers to engineers and managers, have their documents in the platform: passport, residence visa, Emirates ID, work permit and labour card, health insurance and the certificates a role requires (for example the HSE manager's).
  - **Private to the employer.** Only the employing organisation sees a person's documents. Other parties see a compliance status (for example valid, expiring or expired), never the document.
  - **Expiry alerts and share with PRO.** The platform alerts the owning organisation when a document is expiring. A "share with PRO" action opens a case in that organisation's PRO inbox so head office can process it. Linking it to the PRO's email comes later, and the email carries a link only, never the document.
  - **Project organisation chart.** A chart shows every important position on the project: the owner, the consultant firms, the contractors and the person in each department.
  - **Demo.** The demo includes all of this with synthetic people and documents. Staff and company documents leave spec 06's R3 for every party; payroll, WPS and labour accommodation stay later. Real data migration is per customer.
- **Enforced in:** research `docs/product/research/uae-staff-and-company-documents.md`; in progress: the staff documents, PRO case and organisation chart design (upgrades U-61 to U-63) and the dashboards design.
- **Status:** active

### L-047 — 2026-12-07 — Incidents, and every aspect of the project; keep brainstorming useful features

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > Even incidents on site need to have the ability to be handled as well. So this is literally a project management app from all aspects, from finance, HR, inventory, purchases, logistics, equipment rentals, like say they are renting cranes, whatever. Like everything need to be there on this app. I know it's gonna be big, but this is, I mean, a market killer. It would do so well with me. I mean, we can really sell it to many, many clients. Like I have a plan already in mind. So you have to always brainstorm and add more stuff that you believe will be really useful.

- **Interpretation:**
  - **Incidents.** Site incidents are handled in the platform.
  - **Every aspect of the project.** Finance, HR, inventory, purchasing, logistics and equipment hire (for example cranes) are all in the platform. L-042's "no rentals" means property rentals; hiring plant and equipment for the project is in scope.
  - **Brainstorm.** The leader keeps proposing features that would be useful on UAE sites, beyond what the owner lists. The first round is the coverage matrix and upgrades U-61 to U-99.
  - **Release.** Engines that need verified rules (payroll, WPS, VAT, accounting, full inventory) stay in later releases. The demo shows breadth and labels what is planned versus built.
- **Enforced in:** analysis `docs/product/research/coverage-l014-l047-and-brainstorm.md`; in progress: the upgrades U-61 onwards and the R1 sign-off list.
- **Status:** active

### L-048 — 2026-12-07 — The AI has two sides: review hints and an assistant that answers from project records

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > In terms of the AI integration in this system, it has two sides. So one side is the hints that I told you about. When there's a drawing or whatever that is being reviewed from anyone, whoever is uploading that drawing. Well, it could be the contractor uploading it to submit for approval, which should be linked to the consultant and he will get it. Before he uploads, it should give him a hint. Like, let's say, oh, you missed this detail. Oh, there's something in the legends that is not clear, whatever. And whether he want to act based on it or not, that's up to him. It's not like it's a blocker. The same applies for the consultant. The hint will also tell him, by the way, let's say the spacing of the, let's say, smoke detectors is more than the standards, let's say, or any general information like that. Like, I'm just giving you example. So maybe it will say the slab thickness is let's say less than the requirement. So that AI need to be really smart. Like, it should understand the whole code and everything of engineering and UA and constructions and regulations and whatever. So it's this AI agent who is going to be on this app is going to support everyone and at the same time act like really an auditor somehow. But an auditor who doesn't act, he basically shares his idea or shares his thought or shares his knowledge. Also, it should have a chat button with the assistant. Let's say I'm a consultant and I'm already in the app, I'm browsing, and then I open this helper and I ask, do we have any coming soon inspections? And then it will reply based on what is there on the system, what is registered. If there is nothing mentioned, then it will reply, there's no inspection mentioned. This is actually a way that a consultant will know, like, how I remember there's something next week. Seems like nobody entered it to the system. Now, who's going to be entering it? That's going to be case to case. So we'll definitely be doing customization later on once we sell the app for someone.

- **Interpretation:**
  - **Review hints.** When a drawing, specification or submittal is uploaded or reviewed, the AI gives hints: to the uploader before submission and to the reviewer during review. Examples: a missing detail, an unclear legend, smoke detectors spaced wider than the standard, a slab thinner than required. A hint never blocks; the person decides whether to act. The AI advises like an auditor who does not act.
  - **Assistant chat.** A helper button anywhere in the platform answers questions such as "do we have any inspections coming soon?" only from what is recorded, and says plainly when nothing is recorded.
  - **Leader decisions.** A hint that claims a code requirement cites a clause retrieved from the current code text; otherwise it is labelled general engineering practice. Check types are released by measured accuracy. Hints stay private to the organisation that received them unless a reviewer adopts one as a review comment. The assistant is read-only in R1, runs as the asking user under the same access rules, and cites the records it used. Who enters which data is customised per customer.
  - **Relation to earlier entries.** This brings forward the helper agent that L-017 placed in a later phase. Where the model runs for real client data is owner question k, now covering project records sent to the assistant as well as drawings.
- **Enforced in:** ADR-0008 Amendment 2 (in progress); research `docs/product/research/ai-code-corpus-and-drawing-checks.md`.
- **Status:** active

### L-049 — 2026-12-07 — Assistant on every screen, no unit sales, no post-handover phase for now, and the tender stage

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message, answering the leader's questions k, unit sales, l and tender)
- **Verbatim:** the owner's message, quoted in full:

  > Where the AI runs, I didn't understand. I told you it runs in general on the whole platform. Anywhere you are a client, you are a contractor, consultant, you always have the assistant in the bottom, like a chat widget. Unit sales to buyers are not our concerns. That's for the real estate agencies. That has nothing to do with the construction. The year after handover, that I will keep it case to case. I'm not going to include it now because there are many considerations there. So I don't want to go that far. And for the tender, yeah, tender is basically the second stage, I would say, in any project. So first is the client assigning a consultant, then then the project goes into design stage. After design stage, it goes into tender stage. After tender stage, it goes into contractors and everything. So yeah, tender is definitely the tender drawings, which are from the consultant, will be uploaded from that time. Usually at tender, the consultant start giving the drawings and everything into many contractors, and they start like all code, and then they do comparison, and then they finally assign and reward the project to a main contractor, and then the rest follows.

- **Interpretation:**
  - **AI assistant everywhere.** The assistant is a chat widget at the bottom of every screen, for every party: client, consultant, contractor and the rest. Where the model runs (which country processes the data) is a separate question the owner did not understand. It is re-asked in plain words as owner question k.
  - **Unit sales out of scope.** Selling units to buyers belongs to real estate agencies and is not part of the platform. Any unit-sales or buyer feature in the specs is removed.
  - **No post-handover phase for now.** The year after handover (defects liability period, final account, last retention release, performance-bond return) is not included now. It is decided case by case per customer. This closes owner question l. The scope stays project start to handover (L-042).
  - **Tender is a stage of every project.** The order is: the client appoints a consultant; design; tender; then the contractors. At tender, the consultant uploads the tender drawings, specifications and documents and issues them to several contractors. The contractors quote, the consultant compares the bids, and the project is awarded to a main contractor. The rest follows from the award.
  - **Leader decisions.** The tender stage is in R1: tender package and register, invited bidders as limited guests, clarifications and addenda, sealed bids opened only after the deadline, bid comparison, award recommendation and the owner's approval, then the award that brings the main contractor onto the project with the tender documents as its baseline. Bidders never see each other's bids, and bid prices are commercial records visible only to the client side and the consultant running the tender.
- **Enforced in:** in progress: the tender stage design, ADR-0008 Amendment 2 (assistant widget), and spec edits that drop unit sales and post-handover close-out. See `docs/HANDOVER.md` › Active work.
- **Status:** active

### L-050 — 2026-12-07 — Material samples with photos, approved samples visible to the client, and site checks against them

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np` (one dictated message)
- **Verbatim:** the owner's message, quoted in full:

  > By the way, even samples on site that they are giving, whether it was for tiles, for plumbing, that was for anything, usually there are samples submitted for every subcontractor. Those, their pictures need to be attached, the approved ones, of course, not just the no, even submitted. So whatever submissions that are received, they will be also uploaded there. Depending on which party is responsible, they will upload it, and then the references remains there. Why? Because maybe once it's approved, it will definitely whatever is approved will show for the client in his side of the app. So because he will look at those, I mean, and then maybe later on like they approved he saw the approved sample, whatever, but then later on he went randomly and check on site, and then he finds a different material fixed. So he should be able to know such details. So consider that as well. And I told you we need to have much more subsessions running in parallel. Apparently you're always using one or two. I said go 20 whatever.

- **Interpretation:**
  - **Samples are submittals.** Every material sample submitted on site (tiles, plumbing fittings, any material, from every subcontractor) is a recorded submittal. The responsible party uploads it, with photos of the sample as submitted, and the reference stays on the record through every review.
  - **Approved samples reach the client.** Once approved, the sample, its photos and its reference show on the client's side of the platform.
  - **Installed material against the approved sample.** When the client, or anyone checking the site, finds a different material installed, they can compare it with the approved sample and raise it, so a mismatch becomes a recorded issue (a deviation or a non-conformance) and is not lost.
  - **Parallel work.** The owner repeats that 10 to 20 sub-sessions should run in parallel.
- **Enforced in:** in progress: the material samples design, the document control design (PR #69) and the dashboards design (PR #76).
- **Status:** active

### L-051 — 2026-12-07 — The interface follows the MubinFlow look, and the product name is "MubinFlow - Project Management"

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`
- **Verbatim:** the owner's message, quoted in full:

  > btw in terms of the visuals and theme of the interface, it has to follow my other repo <https://github.com/ahmadmhdnabilalzain-bot/MubinFlow> cause eventually this app will be called "MubinFlow - Project Management"

- **Interpretation:**
  - **One look across products.** The web and mobile interfaces use the visual language of the owner's MubinFlow app: its colour tokens, typography, light and dark themes, status colours, logo and favicon. The MubinFlow repository is a reference only. Nothing is copied from it except the design tokens and brand assets, and no code or data from it ships here.
  - **Product name.** The product is "MubinFlow - Project Management" (Arabic: "MubinFlow - إدارة المشاريع"). Page titles read "page · MubinFlow". The name lives in one place in the web app, so it can change without a search across the code.
  - **No business-rule change.** The theme changes how the app looks, not what it does.
- **Enforced in:** in progress: the MubinFlow theme port for the web app (`docs/design/brand-and-theme.md`, theme tokens, brand assets and `apps/web/src/brand.ts`).
- **Status:** active

### L-052 — 2026-12-07 — R1 signed off with every proposed item, and the demo must be perfect

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, the owner's answer to the R1 sign-off list (`docs/product/r1-scope-signoff.md`, items 1 to 35 as the leader numbered them in chat)
- **Verbatim:** the owner's message, quoted in full:

  > no add everything. the demo need to be perfect

- **Interpretation:**
  - **R1 is signed off with every item.** All 35 rows of the sign-off list are in R1, including G-24 (the NCR back-charge decision) and the items the leader offered to defer (U-67, U-69, U-70, U-71, U-42 chat, U-47 stamps and AI hint class (b)). Section 6 of the list ("If R1 has to shrink") is not used.
  - **The demo must be perfect.** The demo environment shows every R1 item working end to end on synthetic data, for every party the demo persona entry offers, with no placeholder screens. The leader treats demo completeness and polish as an R1 exit criterion.
  - **Owner questions still open.** This answer settles R1 scope only. Questions g, i, j, k and m keep their proposed defaults until the owner answers them. The demo runs on synthetic data, so question k does not block it.
- **Enforced in:** `docs/product/r1-scope-signoff.md` (status signed off), `docs/ROADMAP.md` (Phase 1 exit, the demo exit criterion), and the R1 coverage matrix that maps each item to its design, acceptance criteria and demo story (in progress).
- **Status:** active

### L-053 — 2026-12-07 — Site attendance from the devices on site, built in R1

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, sent while the leader was working on the R1 sign-off follow-ups
- **Verbatim:** the owner's message, quoted in full:

  > one more thing we need to add is attendance that is linked into devices they have on site. make sure its also built

- **Interpretation:**
  - **In R1, and built.** Site attendance recorded by devices on site is an R1 item with working code and a demo story, not a design only. It joins the L-052 sign-off as item 36.
  - **Devices.** "Devices they have on site" covers our kiosk (a locked tablet reading the gate card) and the terminals a site already runs: biometric, face, card and turnstile readers, connected directly or through an edge gateway. The design is vendor-neutral because the owner named no brand.
  - **Release change.** ADR-0010 D6 put the device registry, enrolment and kiosk attendance in R2 and the vendor adapters in R3. All of them move to R1, together with the minimal worker deployment record that attendance needs.
  - **No biometric data reaches the platform.** Matching happens on the device. The platform stores the device id, the worker reference, the time and the verification method only. Biometric lawful basis under PDPL stays UNVERIFIED (spec 06 Q-L7), and this choice keeps the platform out of biometric processing either way.
- **Enforced in:** `docs/design/RULINGS.md` §6 (device attendance), the ADR-0010 amendment and the spec 06 and 04 edits (in progress), the attendance code slices (in progress) and the R1 coverage matrix.
- **Status:** active

### L-054 — 2026-12-07 — Keep worker capacity full

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, sent while the leader was finishing reviews and the R1 build plan
- **Verbatim:** the owner's message, quoted in full:

  > why are we slowing down, use more sub sessions

- **Interpretation:**
  - **No idle capacity.** The leader keeps worker capacity full at all times. Finishing reviews or writing plans is never a reason to pause dispatch.
  - **How.** Wave 0 and wave 1 slices of `docs/product/r1-build-plan.md` go to cloud sub-sessions at once, up to the platform's session cap. In-process worktree agents fill the rest, up to the 20-worker limit in L-029.
  - **Order of work.** Slices that touch no shared hot spot start first. Slices that need P-HOT wait for it, and the leader dispatches the next independent slice the moment a worker finishes.
- **Enforced in:** `docs/product/r1-build-plan.md` §0 (leader rulings and status) and the Active work table in `docs/HANDOVER.md`.
- **Status:** active

### L-055 — 2026-12-07 — Owner answers: one shared host, chat limits, AI location, subcontractor money, attendance integrations

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, the owner's answers to business questions g, i, j, k and m and to the attendance terminal question in `docs/HANDOVER.md`
- **Verbatim:** the owner's message, quoted in full, each line answering one open item in order (g, i, j, k, m, the attendance terminals, the blocked government pages):

  > its one host server for all.
  > escrow accounts for what exactly?
  > client or owner or developer can be contacted form the consultant only. for the rest they can all talk to each other.
  > yea doesnt matter where is the ai model
  > no they dont see the sub contractor money.
  > attendance will be an integration later with api depending on the system they fix on site
  > include them in the prompt for local session

  The owner then answered four follow-up questions in the question dialog:

  > Escrow: that has nothing to do with this app. our app is related to the construction not real estate
  > Client chat: Client may message anyone
  > Attendance: Keep base in R1, devices later
  > Government server: Offer a dedicated server, client pays

- **Interpretation:**
  - **g, hosting.** Production is one shared multi-tenant deployment that we run for every host and every project, isolated by tenant and party scope (ADR-0005, FORCE RLS). This supersedes the per-client production hosting in L-031. The demo stays on Render and Neon with synthetic data. If a government client's rules require its own server, it gets a dedicated deployment of the same product on a certified UAE host, at its cost. The code stays portable (ADR-0012) for that reason.
  - **i, escrow.** Out of scope. The product covers construction, not real-estate sales, so off-plan escrow accounts, the escrow bank party, escrow milestones and escrow progress reports are removed from every release.
  - **j, chat.** Only a consultant may start a conversation with the client side (owner, investor or developer). The client side may start a conversation with anyone, and the other party may reply in it. Everyone else on the project (consultants, contractors, subcontractors, suppliers) may message each other freely.
  - **k, AI location.** Where the AI model runs does not matter. AI hints may use a model hosted outside the UAE. The per-project switch stays, as a product control. For government clients the leader keeps it off until the national cloud policy check (GOV-12, GOV-21) is verified, because that is a legal constraint, not a business preference.
  - **m, subcontractor money.** The client and the consultant never see any subcontractor's price, payments or commercial terms, nominated or domestic.
  - **Attendance devices.** No terminal brand is chosen. R1 keeps our own attendance records, the vendor-neutral signed ingest API and the kiosk already designed (L-053). The adapter for each site's own system is built later, through that system's API, once the site has chosen it. This supersedes the part of L-053 that moved vendor adapters into R1.
  - **Local session.** The blocked government pages stay in the local-session brief (L-027). The leader adds these decisions as context, plus research on the APIs of attendance systems common on UAE sites. The brief is kept at `docs/research/local-session-brief.md`.
- **Enforced in:** `docs/design/RULINGS.md` §8 (owner decisions L-055); the ADR-0012 amendment and design updates in the same PR; `docs/HANDOVER.md`; the local-session brief.
- **Status:** active

### L-056 — 2026-12-07 — Hand over to a new Claude account; open no new sub-sessions here

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, sent while the leader was recording L-055
- **Verbatim:** the owner's message, quoted in full:

  > once the current running sub sessions are done dont open new ones. updated the handover fully as i will continue from another claude account. make sure the handover is done perfectly and nothing is missed. i dont wanna repeat myself there for any reason

- **Interpretation:**
  - **This leading session opens no new sub-sessions.** Cloud workers already running finish their current PR and fix rounds. The leader may still review with in-process agents, merge green and approved PRs, and send fix lists to workers already running.
  - **The work moves to another Claude account.** The new leader starts from the repository alone. Sessions created by this account are assumed unreachable from the new one, so every open PR, ruling, fix list, brief and pending dispatch must be written in the repository, not left in chat or in this session's scratchpad.
  - **The owner must never repeat an answer.** Every owner answer to date is in this ledger (L-001 to L-056). A new leader reads it before asking anything, and asks the owner only questions this ledger does not answer.
  - **After the handover, normal operations resume** under the new leader: full worker capacity (L-029, L-054), reviews and merges without asking (L-007). The "no new sub-sessions" limit binds only this account's leading session.
- **Enforced in:** `docs/HANDOVER.md` (full rewrite for the new account), `docs/design/RULINGS.md` §9, `docs/AGENT_PLAYBOOK.md` §9 and `scripts/leader/`.
- **Status:** active

### L-057 — 2026-12-07 — No human co-signer for AI hints; staff documents are checked by the agent, never blocked

- **Source:** chat, session `session_01VEtrwmMHAftPqPrYpHp3np`, the owner's answers in the question dialog to the two open O-2 questions (the independent engineer in `docs/design/ai-review-hints.md` §12, and self-attested staff documents in `docs/design/staff-and-company-documents.md`)
- **Verbatim:**

  > AI engineer: the AI agent need to be build so well that he is more sharp than the best engineer ever.
  > Staff documents: no one checks, one employee will upload them, our agent verifies from the attachment and mention if there is a wrong info entered however he cant stop the process, its just a note

- **Interpretation:**
  - **AI hints.** No independent human engineer co-signs the accuracy gate. The bar is quality: the hints must beat a top engineer's review. The leader signs the gate record for every hint class, (a) and (b), and class (b) is no longer blocked on O-2. In return, the gate is raised so the release needs evidence, not a signature: a larger planted and clean evaluation set, written from real code clauses and drawings and kept apart from prompt tuning; the ADR-0008 H3 thresholds as a minimum; and a re-run on every model, prompt or corpus change. Hints stay advisory: a reviewer adopts or ignores them.
  - **Staff and company documents.** There is no human verification step. One employee of the organisation uploads each document and enters its fields (for example name, number, expiry). An AI check reads the attachment, compares it with the entered fields, and records a note on each mismatch, such as a different expiry date or a name that does not match. The note never blocks saving, clearance or any process. It is visible to the uploading organisation and in the audit trail. The peer-verification and self-attested modes are removed (they answered O-2 differently).
- **Enforced in:** `docs/design/RULINGS.md` §8; the design updates to `docs/design/ai-review-hints.md` and `docs/design/staff-and-company-documents.md` (queued in `docs/HANDOVER.md` › Recommendation).
- **Status:** active

### L-058 — 2026-12-21 — Audit the full repository, then fix batch A with ten parallel Sonnet sub-sessions

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, five messages in order
- **Verbatim:**

  > audit the full repo line by line and find bugs, errors, upgrades and draft a plan
  >
  > Start batch A
  >
  > use sub sessions with sonnet
  >
  > run 10 in parallel
  >
  > sonnet 5.6

- **Interpretation:**
  - The leader audited the whole repository and gave the owner a plan in batches. Batch A is the safety and deployment fixes, and it comes before the rest of the pull request queue that depends on it.
  - "Start batch A" authorises that batch: one pull request per package, a regression test that fails before each fix, one independent reviewer each, and merging under L-007.
  - Batch A runs in ten cloud sub-sessions at the same time, on the Sonnet version the owner named. This narrows the model choice in L-013 for this batch. The cap of 20 in L-029 still stands.
  - The detailed findings stay out of this public repository (L-008) until the fixes are merged. The plan and the findings archive were sent to the owner in chat.
- **Enforced in:** `docs/design/RULINGS.md` §12, `docs/HANDOVER.md` (Active work, batch A).
- **Status:** active

### L-059 — 2026-12-21 — No shared server: every client gets its own copy

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, sent while batch A was running
- **Verbatim:** the owner's message, quoted in full:

  > i dont wanna do the tenant system. for every client, i will duplicate the master repo and do the adjustments they need. this way its easier for me.
  > tenant system will be much riskier for me

- **Interpretation:**
  - Clients never share a server or a database. Each client gets its own copy of the master repository, adjusted to its needs, with its own installation: server, database, file storage, sign-in service and keys.
  - This supersedes L-020 (multi-tenant SaaS) and item g of L-055 (one shared production server). The other items of L-055 stay active, so that entry keeps its status.
  - A government client is no longer a special case, because every client has its own server.
  - The companies on one client's projects (client side, consultants, contractors, subcontractors) still share that client's installation and must still be kept apart. L-023, L-039, L-043 and L-055 m are unchanged.
  - How the copies stay up to date with fixes from the master is a technical matter, decided by the leader in RULINGS §13.
- **Enforced in:** `docs/design/RULINGS.md` §13; ADR-0012 Amendment 1; ADR-0005 Amendment 5; `docs/product/VISION.md`; `CLAUDE.md`; `docs/HANDOVER.md`.
- **Status:** active

### L-060 — 2026-12-21 — The master holds every feature; each client copy is private, named after the client and trimmed to fit

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, explaining L-059
- **Verbatim:** the owner's message, quoted in full:

  > Yeah, because for me, maybe once I will sell it for a consultant, once I will sell it for a main client. So each one would have some differences. Maybe some of them will ask me to do like different colors, different labels, different fields, remove some stuff, adjust some stuff. So what will happen? The master repo will have all the features, everything, like the app at its maximum case. And in case like later a client told me, oh, I don't want that, this is not applicable for my project, whatever, so I will duplicate the repo and I will label it as per that client name. I will make it private at that time, do the adjustment at that time, and then I can sell him the system and host it the way he wants, whether he wants me to host or he will host, whatever. But at that time, I know if he ever calls me one day for a debug issue or whatever or something, I will know it's just this repo. It's not a master repo that I'm giving it to different people and stuff. I mean, I believe this is much more practical to me because I'm a solo founder.

- **Interpretation:**
  - The master repository is the complete product, with every feature.
  - Each sale gets a private repository named after the client. Colours, labels, fields and features are adjusted there.
  - The buyer may be a consultant or the project's client side (L-043). The owner or the buyer may host the installation.
  - Support is simple by design: one client, one repository, one installation. The product must therefore be easy for one person to run, adjust and debug.
- **Enforced in:** `docs/design/RULINGS.md` §13; `docs/HANDOVER.md`.
- **Status:** active

### L-061 — 2026-12-21 — Three portals (client, main consultant, main contractor), no subcontractor login, and full site coverage after the fixes

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`
- **Verbatim:** the owner's message, quoted in full:

  > So the plan is once we're done with all the fixes and bugs and upgrades, whatever, we have to actually add many things because I remember I stopped mid work on this project. I didn't finish it, and it still doesn't cover every single aspect for any construction site in UAE, and it has to cover everything, from HR, from accounting, from all aspects. And I think you have read the project, so it's also different accesses inside. So when someone opens the app, he will select like I'm a client, I'm a consultant, whatever. He will put his username, password, and then each of those authority will have his own different view. So for every project, there will be a setup divided into categories. So let's say subcontractors, what they will do, they will not have an access to the system. The main contractor will do. So the main contractor, the main consultant, like even if there are two consultants, like MEP and civil, whatever, maybe we will do like for very few cases, I will have two in the system, but my plan is to actually have one client, one main consultant, and one main contractor. These are the main different dashboards and different menus and stuff. Why? Because client will not see the financial parts of the contractor. The same applies for the consultant, so they don't see each other finance and what's happening in terms of the payment. But if there is a delay of a payment, yeah, that should be like a notification. So if a payment is due for the contractor, the consultant should be aware, the client should be aware that the consultant, for example, didn't cash him up still, or any related issues like that in general should pop up in the system. And in terms of the documentation process, the fields, HR, safety, incident reports, material delivered on site, inspection reports from within the team, and like the consultant is doing, let's say, a weekly inspection on the concrete slab or something or anything, he should be able to enter all those data there. The system need to be reading documents. Even if someone took a picture of something, he can attach it. And the client will see the overlook of the view of the project. So in compared to the original plan, where are we in the weekly progress? What's happening in the weekly meeting? He will get the minutes and the details. He would know if there is any major issue or fines or stuff like that, how many laborers are active on site, everything. So he will know everything from because he's the owner eventually, whether he was a developer or owner or whatever, he is funding the project. So he should know what's going on. If there is any inspection that happened from that is booked, for example, for civil defense or municipality, DIWA, whatever, there should be a notification that there is an inspection booked, and it will happen anytime between 2 weeks, for example, because they never say on which date. And when it happens, the exact report need to be uploaded on the system. Like literally, it should cover every single aspect. Chats between departments, like if the consultant want to chat with the main contractor, because the main contractor will have all his main engineers there. I'm not giving access for the laborers. Laborers will be entered only in terms of their IDs, passport, and whatever permits is needed. But like every main engineer who's inside, in every site there will be usually those cabins where they sit. So whoever sits in those cabins should have an access to the system. And yeah, this is the whole point of this project. And this project doesn't exist anywhere in the world. I've checked. If you know any app that is similar to this and you can like get some hints from it that will help us in the push, feel free to do that. But as far as I know, there's nothing like that. And I'm sure this will sell really good for me.

- **Interpretation:**
  - **Order of work.** The fixes come first. Then the build continues until the product covers every aspect of a UAE site, including HR and accounting (confirms L-014 and L-047).
  - **Three portals.** A project normally has one client, one main consultant and one main contractor. Each has its own menu, dashboards and views. A second consultant (for example MEP) is supported as the exception.
  - **Subcontractors have no login.** They stay on record, and the main contractor enters and submits everything for them. This replaces the subcontractor sign-in in L-023, L-041 and L-045. Subcontractor delays stay visible (L-039).
  - **Who has a login.** The office staff in the site cabins: engineers, managers, document controllers, safety, HR and accounts. Labourers never log in. They are records with their ID, passport and permits.
  - **Sign-in.** The person picks their party, then enters a username and password, and lands in that party's portal.
  - **Money walls.** The client and the consultant do not see the contractor's internal finances, and no party sees another party's internal finances. A late or stuck payment is a notification to all three, naming the step and who holds it. The leader reads this as covering internal money (costs, margins, payroll, subcontract and supplier prices). The payment claim under the main contract stays visible to those who must certify or pay it. The owner is told of this reading.
  - **Client overview.** Progress against the original plan, weekly progress, meeting minutes, major issues, fines, active labour on site, inspections and their reports.
  - **Authority inspections.** A booking can be an open period (for example "any time in the next two weeks") and notifies everyone. After the visit, the authority's report must be uploaded.
  - **Data entry.** Every record takes photos and documents, and the system reads the documents. The consultant records its own site inspections.
  - **Chat** between the parties' engineers stays, under the rules of L-055 j.
  - **Similar products.** The leader may study them for ideas.
- **Enforced in:** `docs/design/RULINGS.md` §14; `docs/HANDOVER.md` (Recommendation 2 and 3).
- **Status:** active

### L-062 — 2026-12-21 — The client and the consultant do not see the amount of the contractor's payment claims

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, the owner's answer to the leader's question "Should the client and consultant see the amount of the main contractor's payment claims?"
- **Verbatim:** "no they shouldnt"
- **Interpretation:**
  - The amount of a payment claim is visible only to the contractor that raised it. This replaces the leader's reading in L-061, where those who certify or pay a claim would see its amount. For payment claim amounts it also narrows L-038.
  - The client and the consultant see that a claim exists, its number and period, its stage, its due date, how late it is and who holds it. They get the late-payment notifications of L-061.
  - Certifying and paying the amount itself happens outside the product. The product records that a step was done, by whom and when.
  - The question covered payment claims only. Prices in variations carry no money in R1, so the owner is asked about them when that work is planned. Bids at the tender stage stay visible to the client side and the consultant who runs the tender (L-049).
- **Enforced in:** `docs/design/RULINGS.md` §14; `docs/HANDOVER.md` (Recommendation 2).
- **Status:** active

### L-063 — 2026-12-22 — Alexandria is the Arabic typeface, and every font must be free for commercial use

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`. The last quote answers the leader's question "Which one do you want: 1, 2 or 3?", where 1 was Alexandria, 2 Almarai and 3 Cairo, shown on the same sample screen.
- **Verbatim:** "is there a better font for the arabic. i dont like this one"
- **Verbatim:** "make sure whatever font we use is commercial free"
- **Verbatim:** "1"
- **Interpretation:**
  - Alexandria replaces IBM Plex Sans Arabic in the app. Latin text and digits stay in IBM Plex Sans.
  - Generated documents use the same typefaces, as the leader told the owner with the options.
  - Only fonts whose licence allows free commercial use may be bundled, in the app, in documents and in every client's copy. Their licence texts ship with them.
- **Enforced in:** `apps/web/src/styles/tokens.css`; `apps/web/src/theme/font-licences.test.ts`; `docs/design/brand-and-theme.md`; ADR-0017 D2 (amendment).
- **Status:** active

### L-064 — 2026-12-22 — A virus scanner in every installation, if it is free

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, the owner's answer to the leader's question "Should every client installation include the virus scanner, at about $28 to $44 a month?"
- **Verbatim:** "if free yea"
- **Interpretation:**
  - Every client installation includes the free scanner ClamAV. It runs on the server the installation already has. No paid scanner, paid signatures or separate paid machine.
  - The amounts in the question were an estimate for extra server memory, not for the program. The slice makes the scanner as small as it can and measures it. The leader tells the owner from which server size on it costs nothing extra, before the first client installation.
  - Nothing is bought on the strength of this answer. If a client's server is too small, the owner is asked again.
- **Enforced in:** `docs/design/RULINGS.md` §15; `docs/HANDOVER.md` (Active work, uploads).
- **Status:** active

### L-065 — 2026-12-22 — Work through the night without waiting for the owner

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`
- **Verbatim:** "I am gonna go sleep for few hours and leave you running. So dont expect me to reply. Keep building and upgrading"
- **Interpretation:**
  - The leader keeps building the next slices of the plan and merges what is reviewed and green (L-007). It asks nothing that needs an answer.
  - It buys nothing, puts nothing online and changes none of the owner's business decisions. A question only the owner can answer is written down, and the work goes on around it.
  - The owner gets a short summary in plain words on return.
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-066 — 2026-12-22 — Keep going through the second night

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`
- **Verbatim:** "I am going to sleep now, keep going"
- **Interpretation:** as L-065. The build goes on, nothing is bought or put online, no business decision is changed, and the owner gets a short summary in plain words on return.
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-067 — 2026-12-22 — A detailed handover every 30 minutes, with the chat history

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`
- **Verbatim:** "Update the handover of the repo every 30 minutes and make sure its really detailed and includes the chat history. I dont wanna repeat my self again if i use another account of claude"
- **Interpretation:**
  - The leader brings `docs/HANDOVER.md` up to date every 30 minutes while it works, in more detail than before. This adds to L-010.
  - `docs/CHAT_HISTORY.md` holds the conversation: the owner's words, the answers and every promise. The ledger stays the authority on instructions.
  - The repository is public for now (L-008). Personal data, account and billing matters, and anything about work outside this project stay out of both.
- **Enforced in:** `CLAUDE.md` (rule 6); `docs/HANDOVER.md`; `docs/CHAT_HISTORY.md`.
- **Status:** active

### L-068 — 2026-12-23 — Audit the whole repository again, apply the fixes, and continue the interrupted work

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`
- **Verbatim:** (one sentence about the owner's account is left out, as L-067 says)

  > Audit the repo fully line by line then check if there are any fundamental issues in the code or bugs, check what is needed as an upgrade and what fixes are required, then start applying them.
  >
  > make sure you continue the existing work from handover. Use as many sub sessions as possible.

- **Interpretation:**
  - The leader audits every file of `main`, looks for fundamental faults, bugs and useful upgrades, and has the fixes made without a further go-ahead (L-005, L-007).
  - The interrupted work of the handover goes on at the same time, the first demo story first.
  - The number of workers goes to the cap of 20 (L-029).
  - Findings that are not fixed yet stay out of this public repository (L-008), as in L-058. The owner gets them in chat.
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-069 — 2026-12-23 — The handover every 30 minutes, again

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`
- **Verbatim:** "Update repo handover every 30 minutes"
- **Interpretation:** confirms L-067. The leader keeps the handover and the chat history up to date every 30 minutes while it works. A second scheduled reminder now runs half an hour after the first, because one reminder can run only once an hour.
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-070 — 2026-12-23 — A free database and server project for the demo

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`
- **Verbatim:**

  > And btw you are connected to supabase so you can create a free project for this app
  >
  > The same applies for render

- **Interpretation:** the leader may create a project for this app in the connected Supabase and Render accounts, as long as it is free. Anything that costs money is still asked first, with the amount. Only synthetic data goes there (L-008, L-031). Projects of the owner's other apps in those accounts are never touched.
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-071 — 2026-12-23 — UAE regulation reference from the owner

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, with eight files: one for each emirate, and draft letters that ask the authorities for missing documents
- **Verbatim:** "and here are the regulations i was able to get for UAE. not perfect 100% but good enough for testing."
- **Interpretation:**
  - The files are the source for the rule data of the test and demo installations: approvals, inspections, dates and limits, and the first checks of the AI hints. They also close open facts of our own research where an entry was read on an official source.
  - An entry keeps its ID, source link and confidence. Something the files do not hold is "not found", never "no such rule".
  - They are not good enough for a real client: a rule is checked at its source before a client's installation relies on it.
  - The files themselves stay out of this public repository until the owner decides; only the facts the product uses go in, each with its source.
  - The letters are drafts. Nobody but the owner sends them.
- **Enforced in:** `docs/HANDOVER.md` (Active work); the rule data that follows.
- **Status:** active

### L-072 — 2026-12-23 — The regulation files may be public

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, answer to the question whether the regulation files may go into the repository while it is public
- **Verbatim:** "Yea they can go in public"
- **Interpretation:** the eight files of L-071 go into this repository. This replaces the line of L-071 that kept them out. The rest of L-071 holds: good enough for testing, checked at the source before a client relies on it, and the letters are sent by nobody but the owner.
- **Enforced in:** `docs/product/source/regulations/`.
- **Status:** active

### L-073 — 2026-12-23 — The owner's target is tomorrow

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, answer to the leader's estimate of 6 to 8 more weeks for Release 1
- **Verbatim:** "6-8 weeks? my plan is tomorrow"
- **Interpretation:** the owner wants something finished on 24 December 2026. The leader told the owner that all of Release 1 is not possible by then, and works towards the first demo story, complete and ready to go online. What the owner needs it for has been asked. Nothing that costs money starts without a clear yes (L-070), and no review or check is dropped for speed (L-012).
- **Enforced in:** the order of work in `docs/HANDOVER.md`.
- **Status:** active

### L-074 — 2026-12-23 — A project on Render now, Supabase later

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`
- **Verbatim:**

  > create one for supabase. free one. and on render a new project.
  >
  > leave supabase later. is render enough?

- **Interpretation:** the second message replaces the Supabase part of the first. An empty project for this app exists on Render since 23 December and costs nothing. The demo is planned with Render first. Services that cost money still need a clear yes with the amount (L-070).
- **Enforced in:** `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-075 — 2026-12-23 — Tomorrow is a demo for a client

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, answer to the question what the target of L-073 is for
- **Verbatim:** "just for the sake of me showing a demo for a client"
- **Interpretation:** for 24 December the app is shown, not used: the first demo story with example data that looks like a real project, in English and Arabic. Only synthetic data. What cannot be clicked yet is not shown as if it could.
- **Enforced in:** the order of work in `docs/HANDOVER.md`.
- **Status:** active

### L-076 — 2026-12-23 — The interface must look really professional

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, about the demo for a client
- **Verbatim:** "visuals have to be really professional though. i dont want a cheap interface"
- **Interpretation:** every screen the client sees on the demo is looked at by the leader in both languages, on a laptop and on a projector size, before it is shown. A screen that looks unfinished is improved or left out of the demo. Correct function is not enough.
- **Enforced in:** the review of the demo screens, `docs/HANDOVER.md`.
- **Status:** active

### L-077 — 2026-12-23 — Drawings, CAD, printing and notes: no other tool needed

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, six messages in a row
- **Verbatim:**

  > autocad drawing need to be detailed. same as revit
  >
  > ability to covert cad to pdf also
  >
  > ability to connect to printer on site
  >
  > ability to make something on the drawing
  >
  > for submittals also. ability to make and add notes
  >
  > literally anything that the engineers would need should be done on the app. they should require any extra tools

- **Interpretation:** read as "they should not require any extra tools", in line with L-014 and L-016. Drawings from AutoCAD and Revit are shown in full detail, and the example drawings look like real ones. A CAD file becomes a PDF inside the app. Drawings are printed from the app on the printer of the site. Engineers mark a drawing and add notes, in a submittal and on the drawing. A converter or licence that costs money is asked first, with the amount.
- **Enforced in:** `docs/design/markup-and-stamps.md`, `docs/HANDOVER.md` (Active work).
- **Status:** active

### L-078 — 2026-12-23 — The assistant knows the regulations, and its hints are accurate

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`
- **Verbatim:**

  > and the AI assistant should be linked and accessing the knowledge and regulations so that he can also give hints. and they have to be accurate 100%

- **Interpretation:** the assistant and the review hints read the regulation reference (L-071, L-072) beside the records of the project. No AI model is right every time, so the rule is built around that: a statement about a regulation is shown only with the entry it comes from, checked by our code and not by the model; what is not in the reference is answered with "not in the reference"; an entry that nobody has confirmed at its source says so; and a limit is compared by our code, never by the model. A hint never blocks and never decides (L-057).
- **Enforced in:** `docs/design/ai-review-hints.md`, `docs/design/project-assistant.md`, ADR-0008.
- **Status:** active

### L-079 — 2026-12-23 — The demo stays for more client meetings, on Render alone if that is enough

- **Verbatim:** three messages while the leader asked for the budget of the online demo:

  > so we need neon and supabase?
  >
  > why delete after showing? i might keep meeting clients
  >
  > if render alone is enough then better

- **Interpretation:** the online demo is kept, paused between meetings and set back to its start for each client. One provider is preferred: the database goes to Render too, if its database lets us create the separate roles that keep the companies apart; only otherwise does it go to Neon. Supabase is not part of it. Not yet a yes to an amount.
- **Enforced in:** `docs/deployment/demo-cost.md`, `docs/deployment/demo-render-neon.md`.
- **Status:** active

### L-080 — 2026-12-23 — The demo has no user names and passwords

- **Verbatim:** right after "if render alone is enough then better":

  > cause there wont be user name and passwords for demo

- **Interpretation:** nobody types a user name or a password in the online demo. The person who shows it opens a link and chooses whom to be, for example the contractor or the consultant, and changes sides with a click (L-031, `docs/design/demo-persona-entry.md`).
- **Enforced in:** `docs/design/demo-persona-entry.md`, `docs/deployment/demo-render-neon.md`.
- **Status:** active

### L-081 — 2026-12-23 — The demo shows a full project, everything filled, and looks really good

- **Verbatim:** the answer to "do you approve creating the demo on Render, keeping it for your client meetings, and spending up to $50 a month?":

  > Yeah, but you gotta make sure that it's fully ready, not just, for the AI assistant, it's fine if it's off during the demo, uh, but other functions, like they really need to be shown really well, like a sample of like demo data fully there. Imagine like if it's a real project, I want to see literally everything, like labors, their permits, their IDs. Come up with fake stuff, it's okay, but eventually I need it to be all filled because I want to show him the capabilities, everything. So financial data, permits, governmental inspections, drawings, submittals. Some are rejected, some are not. Some samples, pictures of flooring, let's say, or plumbing or whatever. Drawings for electrical systems, different ones like substation. I don't know, not substation, like PCBs and transformer, or literally like every component in a building. Fill in the demo data that way so that it shows like a real app, and at the same time make sure the visuals are really nice. So for the logo, it's gonna be called it's Mubin Flow logo. And then dash projects.
  > mubinflow.ae for reference logo

- **Interpretation:**
  - Yes to the online demo on Render, up to 50 USD a month, once it is fully ready.
  - The assistant may be off in the demo.
  - Every area is filled with invented data: people with documents and permits, money, authority permits and inspections, drawings of every building system, submittals in every state, materials with pictures.
  - Areas that have no API yet get read-only screens in the demo build only, marked as a preview, so that nobody is told that they are finished.
- **Enforced in:** the showcase brief in the text of #400, then `docs/design/demo-showcase.md`.
- **Status:** active

### L-082 — 2026-12-23 — The product is called "MubinFlow - Projects"

- **Verbatim:** right after L-081:

  > the name will be for this product is "Mubinflow - projects"

- **Interpretation:** supersedes the product name in L-051 ("MubinFlow - Project Management"); the look of L-051 stays. The logo is the MubinFlow wordmark of <https://mubinflow.ae>, then a dash and "Projects". Arabic: "MubinFlow - المشاريع".
- **Enforced in:** `apps/web/src/brand.ts`, `docs/design/brand-and-theme.md`.
- **Status:** active

### L-083 — 2026-12-23 — The full picture for everybody: specified against submitted for every system, deadlines, subcontractors by email, and tasks out of the weekly meeting

- **Verbatim:** one dictated message:

  > I don't know if you have made this in the programming of the code, but I told you that this goes from the stage of design stage to the tender stage to the actually starting the actual work. So when you, for example, like for a consultant, when he's reviewing submittals, automatically there should be a comparison between, for example, the specification for, let's say, fire alarm system between the what was specified and in the initial stages and vendor list and everything, and what was submitted by contractors for every single system. That's the point of the submittals. And the comments, reviews, the deadline that he will set for reviews, for resubmission, the date in which he stamped it. So everything, like I told you, I mean, you can do your research to understand if there are stuff missing you don't know in UAE, especially Dubai. But literally every single aspect of the project need to be done. So anyone who would browse, like a client, if he would browse into this app, he wouldn't need to even text or call or check with anyone. He has the full picture. The same applies for the consultant. Anyone who has an access from the consultant office on the system, he will never need to actually ask the contractor any question because everything will be on the system. The same applies for the contractor and the subcontractors. Now, subcontractors don't have an account. However, if the main contractor want to issue a document for a subcontractor, like because he will do the submission for him. So if a subcontractor is he want the project, for example, to do the decorative work inside, for example, the apartments, or he will do the let's say the soundproofing or anything that was won by a subcontractor, then those documents as well are uploaded, but through the main contractor. And if the consultant has already given comments, he can directly print them up and then share them with the subcontractor on his email directly there. So there should be an option of send as an email with the attachment. And also when it comes to the chatting is between whoever is having an account. So subcontractors don't have an account, but we need to show it also. The weekly meeting, how is it coming in the system? How is it automatically linking tasks to the people related? Like, let's say if during the weekly meeting the consultant told the main contractor, you will have to do something specific and I want to check it on Tuesday on the system, it will automatically show for him as a task. And if the consultant goes and checks it on Tuesday and he doesn't find it done, then he can also flag it on the system as well. And like everything, literally everything. I mean, I cannot speak for like half an hour just telling you what are the examples one by one, but it's literally everything.

- **Interpretation:**
  - **Specified against submitted.** The requirements of each building system and its vendor list are fixed as data in the design stage and frozen at tender. A submittal answers them one by one, and the platform compares by rule: complies, deviates, missing, maker not on the list. The consultant sees it beside the documents and decides. This is new: the design so far shows two documents side by side only.
  - **Deadlines.** The review has a due date, the consultant sets the date for the resubmission, and the dates of the review and of the stamp are shown.
  - **Subcontractors** have no login (L-061). The main contractor submits for them, prints the answer of the consultant, and sends it from the platform by email **with the attachment**. This is an exception to the rule of ADR-0015 that an email carries links only: it holds for this act of a person, to the recorded contact of that subcontractor, for documents of its own work, and it is logged.
  - **Chat** is between people who have an account (L-055 says who may start one).
  - **Weekly meeting.** An action of the minutes becomes a task of the person responsible, with the day of the check. Who asked for it checks it on that day and flags it when it is not done.
  - **Completeness.** The leader looks for what is missing in how a project runs in the UAE, Dubai first, so that nobody has to call anybody.
- **Enforced in:** in progress: the comparison (`claude/p4-showcase-systems`), the gap analysis and the design (`claude/p4-dubai-gaps`), the demo pages, then the build plan.
- **Status:** active

### L-084 — 2026-12-23 — The buyer is a developer or a consultant, never a contractor; the demo is ready for either

- **Verbatim:** the answer to the leader's question whether tomorrow's client is a developer, a consultant or a contractor:

  > No, the client could be anyone. Don't rely on this. You have to make it ready for anyone. Contractors will never be my clients. So either my client will be a developer, which is a client basically, or a consultant. So a contractor is never a client. Why would a contractor buy the system from me? I mean, he's the the weakest authority in a project. So it will be either the consultant or a client.

- **Interpretation:**
  - This confirms L-043 and L-045: the customer is a developer or a consultant. It replaces the target of L-019 (main contractors first).
  - The demo opens from the developer's side and from the consultant's side equally well. Those two sides are finished first and shown first. The contractor's side stays in the demo, because it is where drawings, workers and claims come from.
  - Each of the two sees only what the rules allow (L-055, L-061, L-062), so their own pages must be full without the contractor's internal data.
- **Enforced in:** in progress: rule 11 of the showcase brief and `claude/p4-demo-entry`.
- **Status:** active

### L-085 — 2026-12-23 — The look of the app follows option B, "Daylight Gallery", worked out for the PC

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, with a design page of three directions for the phone (A "Orbit Glass", B "Daylight Gallery", C "The Machined Line").
- **Verbatim:** "can the app have such visuals (option B)"
- **Verbatim:** "i know its mobile view here only but you can have an idea about the direction and other stuff. and accordingly edit them to suit PC view"
- **Interpretation:**
  - Option B replaces the green theme of 21 December: ink on daylight, one yellow that means "now" or "waits for you", very large words and figures, metal-edged glass for the one thing that matters on a page, pictures hung like prints, hairlines in place of boxes. Dark and light are equals.
  - It is worked out for a PC first. Registers and forms keep the look in a compact form, without glass and without movement, because an engineer works in them all day.
  - Red, green and blue stay for statuses (rejected, approved, information), always with a word: an approval code must never depend on the brand colour.
  - Latin text becomes Inter, which is free for commercial use. Alexandria stays the Arabic typeface (L-063): the design page shows another one, and the owner had chosen Alexandria over it.
- **Enforced in:** in progress: `claude/p4-daylight`, `docs/design/brand-and-theme.md`.
- **Status:** active

### L-086 — 2026-12-23 — The client sees the price of a variation

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, the owner's answer to the leader's report that the developer will see the price of a variation it has to approve on its own contract, and that consultants see only that there is a price.
- **Verbatim:** "yea for variation the client will see."
- **Interpretation:**
  - The client sees the price of a variation on a contract to which it is a party. This answers the question that L-062 left open.
  - Consultants see that a variation has a price, not the amount.
  - Unchanged: amounts of payment claims stay with the contractor that raised them (L-062), and nobody on the client's or consultant's side sees subcontractor money, prices of subcontract variations included (L-055).
- **Enforced in:** `docs/design/RULINGS.md` §14; the money pages of the demo (#428); the variations module M13.
- **Status:** active

### L-087 — 2026-12-23 — No worker may stand still

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, while the parts of the demo were being built.
- **Verbatim:** "make sure no sub session is stalling"
- **Interpretation:** L-004 holds without exception. The leader checks what a worker really does (its log, its pushes, its changed files), not only its status, gives a finished worker its next task at once, and keeps an alarm that reports a branch without a commit for 35 minutes.
- **Enforced in:** `docs/AGENT_PLAYBOOK.md`; the check of the leader every 5 minutes.
- **Status:** active

### L-088 — 2026-12-23 — The new look is approved

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, the owner's answer to the second set of pictures: the home of the developer and of the consultant, Arabic, and a drawing under review.
- **Verbatim:** "yea much better"
- **Interpretation:** The look of L-085 as worked out for the PC is the direction for the whole app. It is carried across every area without asking again.
- **Enforced in:** `docs/design/daylight-gallery.md`; `claude/p4-daylight`.
- **Status:** active

### L-089 — 2026-12-23 — The trial on Render may start, once everything runs

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, the answer to "May I start the trial run on Render this evening?".
- **Verbatim:**

  > dont worry about my timing of meeting.
  > you do a trial whenever you want
  >
  > just make sure its ready for the trial. so make sure things are running 100% prior trial cause it will be a direct deployment

- **Interpretation:**
  - The leader may deploy the demo to Render without asking again, inside the 50 USD a month of L-081.
  - Condition: before the deployment the joined version runs completely on our own machines: the rehearsal of the set-up, the story from sending to the stamped answer, and every area for the developer, the consultant and the contractor. The first deployment is the real one, not an experiment.
  - The time of the meeting on 24 December is not asked again. The demo is planned to be ready before the morning.
- **Enforced in:** the gate in `docs/HANDOVER.md`, row #454; `docs/deployment/demo-render-neon.md`.
- **Status:** active

### L-090 — 2026-12-23 — The cost forecast and the prices of variations are the developer's alone

- **Source:** a worker session, `session_01MHFn2qNgUf643k1c9FGPfc`, 14:08 UTC. The owner chose one of two answers to "May the client's cost consultant see the variation prices and cost forecast?"
- **Verbatim:** "Keep it developer only"
- **Interpretation:** The client's own cost consultant sees neither the price of a variation nor the forecast of the final cost. L-086 stands: the client sees the price on its own contracts, consultants only that there is one.
- **Enforced in:** #466; `docs/design/RULINGS.md` §14; the variations module M13.
- **Status:** active

### L-091 — 2026-12-23 — No other tool for any party, and some clients own their main contractor

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`. The owner's answer to a comparison with CMiC, Odoo, Zoho FSM and Fieldwire, in which the leader had advised to connect to the client's accounting software instead of building accounting.
- **Verbatim:**

  > the client or consultant or contractor shouldnt require any tool apart from our app. its true we sell to clients or consultants. but some clients actually own the main contractor and its a sub company for them

- **Interpretation:**
  - L-016 holds for every party, not only for the site. The advice to leave accounting to other software is withdrawn: company accounting (general ledger, payables, receivables, bank, statements) is part of the product. It answers the open decision of release 4 in `docs/product/modules/07-finance-and-tax.md`.
  - Connections to other systems stay, for clients who want to keep what they have. They are never a condition for using the product.
  - What the law puts elsewhere stays there: filing with the tax authority, the accredited provider of electronic invoices, the banks, the portals of the authorities. The product prepares and follows these steps.
  - The buyer is still a developer or a consultant (L-084). A developer may own the main contractor, so the contractor's side has to be as complete as the others: labour, payroll, purchasing, plant, cost.
  - Whether a client that owns its contractor sees the contractor's money is a business question, asked on 23 December. Until it is answered L-055 and L-062 hold for every client.
- **Enforced in:** `docs/product/VISION.md`; `docs/product/modules/07-finance-and-tax.md` §2; in progress: a design for companies of one group.
- **Status:** active

### L-092 — 2026-12-23 — A client that owns its contractor gets that part programmed for it

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`. The answer to the question left open in L-091: does a client that owns its main contractor see the contractor's money?
- **Verbatim:**

  > yea when client own the contractor we will program that specially for that client

- **Interpretation:**
  - The product stays as L-055, L-062 and L-086 say for every client: the contractor's money is hidden from the client side.
  - A client that owns its contractor gets this in its own copy (L-060), agreed with that client when it buys. Nothing is built for it now, and the master gets no such switch.
  - Whoever builds it then keeps two things: named people see both sides, not everybody at the client, and one person never both submits and approves the same record. The consultant sees nothing more than before.
- **Enforced in:** `docs/design/RULINGS.md` §13 (client copies); `docs/HANDOVER.md`. The design for companies of one group that L-091 names is not needed until such a client signs.
- **Status:** active

### L-093 — 2026-12-23 — The sub sessions are checked every five minutes

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`.
- **Verbatim:**

  > check sub sessions every 5 minutes

- **Interpretation:**
  - Repeats L-004 and sharpens L-087: the check runs by the clock, not only when a session reports or the owner asks.
  - At each check, a session that is idle gets its answer or its next task at once, and one that hangs is interrupted and restarted.
  - The owner hears of it when something was stuck, was decided, or changes a plan.
- **Enforced in:** a five-minute job in the session of the leader. It lives in that session only: a new leader sets up its own (`docs/HANDOVER.md`).
- **Status:** superseded by L-106

### L-094 — 2026-12-23 — A brochure for clients, with everything shown as on

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`.
- **Verbatim:**

  > create for me a pdf that i can share with any client showing the specs we have and features. include future builds as well in it
  >
  > something like this (with an uploaded sheet of another MubinFlow edition)
  >
  > 3 pages are fine
  >
  > omg did you really mention what works today and is the future? assume everything is working from now.
  >
  > cause by the time i sell this. the app will have literally all the upgrades done. so we mention that everything is on

- **Interpretation:**
  - Three pages in the family of the owner's other editions, describing the complete product, without labels for what is built and what is planned.
  - Every module the sheet names, from releases 1 to 5, has to be done before it is sold.
- **Enforced in:** the PDF sent in chat on 23 December. It is not in this repository.
- **Status:** active

### L-095 — 2026-12-23 — A realistic picture of the building

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`.
- **Verbatim:**

  > i dont like the picture of the building. can you generate something more realistic

- **Interpretation:** the drawn tower on the Progress page and in the brochure gives way to a photo-like picture. Floors can still be chosen in the app.
- **Enforced in:** the brochure; the app after the first deployment, as an update.
- **Status:** active

### L-096 — 2026-12-23 — A detailed specification of ten pages

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`.
- **Verbatim:**

  > now give a bigger pdf with 10 pages that is more detailed.

- **Interpretation:** a second, longer document for clients beside the three-page one of L-094, with the same rule: every module is shown as part of the product.
- **Enforced in:** the document itself, which is not in this repository; L-094 binds what it names.
- **Status:** active

### L-097 — 2026-12-23 — "Projects" belongs to the logo

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`.
- **Verbatim:**

  > why the text size for the word "projects" next to mubinflow look off

- **Interpretation:** the word stood in another typeface and, on the start page, at about 60 % of the size. The wordmark, the dash and "Projects" are one logo: the same letters, one scale, one baseline, wherever the product is named.
- **Enforced in:** `Lockup` in `apps/web/src/components/ui/wordmark.tsx`, the start page of the demo, `docs/design/brand-and-theme.md`; the two brochures.
- **Status:** active

### L-098 — 2026-12-23 — No deployment today; close the sub sessions, merge, and hand over in full

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, about 18:21 UTC.
- **Verbatim:**

  > are there any open prs not merged?
  >
  > i think we will not deploy today. its better if you close all these pending sub sessions and merge whatever open PRs are there and do a final full handover that mentions all the pending builds remaining

- **Interpretation:** the first update of the hosted demo is not deployed. Every sub session pushes its work, writes what is left into its pull request, and is closed. Every pull request that is approved and passes the checks goes to `main`; one that is unfinished, or whose review found a fault, stays open and is named in the handover with what it needs. The handover lists every build that remains. The checks every five minutes (L-093) end with the sessions they were for.
- **Enforced in:** `docs/HANDOVER.md` and `docs/CHAT_HISTORY.md`.
- **Status:** active

### L-099 — 2026-12-23 — The handover carries the plan to continue every pending build

- **Source:** chat, session `session_01MHFn2pmJyvNikjPxyrMQCK`, about 18:32 UTC, while the final handover was being written (L-098).
- **Verbatim:**

  > yea the handover should include the plan to continue all pending builts

- **Interpretation:** a list of what is missing is not enough. The handover says in which order it is built: six steps for release 1, with lanes that run side by side, the order inside each lane, and when a step is done. Every pending slice has exactly one place in it. The later releases follow after that.
- **Enforced in:** `docs/product/pending-builds.md` ("The plan to finish it") and `docs/HANDOVER.md` ("The plan to continue all pending builds").
- **Status:** active

### L-100 — 2027-01-01 — Check the handover, audit the plan, and open the sub sessions needed to finish

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:20 UTC.
- **Verbatim:**

  > check the handover of the project properly, audit the plan, open as many sub sessions needed to proceed and fully finish the project perfectly

- **Interpretation:** the pause of L-098 is over. The leader checks the handover and the plan against the code, corrects them, and runs as many workers side by side as the plan allows, within L-029. Deployment to the hosted demo is not part of this ask.
- **Enforced in:** `docs/product/pending-builds.md` and `docs/AGENT_PLAYBOOK.md` §10.
- **Status:** active

### L-101 — 2027-01-01 — Remove sub sessions that are done or irrelevant

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:25 UTC.
- **Verbatim:**

  > there are many sub sessions opened here. whatever is done or irrelavant then remove it

- **Interpretation:** a sub session of this project is archived, not deleted, once its work is on `main` or replaced. The sessions of other projects stay as they are. From now on the leader archives a worker as soon as its lane is finished.
- **Enforced in:** the leader's loop.
- **Status:** active

### L-102 — 2027-01-01 — Take the project off Render until it is fully done

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:30 UTC.
- **Verbatim:**

  > and if this project is deployed on render you can remove that also. we will do that once the project is fully done

- **Interpretation:** the demo on Render goes, and comes back only when the product is finished. This replaces the part of L-079 that keeps the demo between meetings. Only the parts of this project are touched; the owner's other projects on Render stay.
- **Enforced in:** `docs/HANDOVER.md`, "The demo is off until the product is finished".
- **Status:** active

### L-103 — 2027-01-01 — Nothing is spent on Render until the project is fully done

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:33 UTC.
- **Verbatim:**

  > i dont wanna spend anything on render at the moment until the project is fully done

- **Interpretation:** the approval of up to 50 USD a month (L-081, L-089) is suspended until the owner says that the project is done. No session switches a Render service on or creates one.
- **Enforced in:** `docs/HANDOVER.md`.
- **Status:** active

### L-104 — 2027-01-01 — As many sub sessions as needed, and finish soon

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:37 UTC, after the leader had given the number of pending pieces and the target of the project.
- **Verbatim:**

  > all good. open as many sub sessions as you need. we need to finish as soon as possible all those pendings

- **Interpretation:** the target as told is confirmed. All twenty places of L-029 are used, and a place that becomes free gets the next lane at once. Quality and reviews stay as they are.
- **Enforced in:** `docs/HANDOVER.md`, "Active work".
- **Status:** active

### L-105 — 2027-01-01 — No limit to the number of sub sessions

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:38 UTC.
- **Verbatim:**

  > i have no limit for amount of sessions. use as many as possible

- **Interpretation:** the cap of 20 in L-029 is gone. Every lane that can start runs, up to what the platform allows. What limits it: lanes that wait for each other, the shared checks of GitHub, and reviews, which are never skipped.
- **Enforced in:** `CLAUDE.md`, `docs/AGENT_PLAYBOOK.md`.
- **Status:** active

### L-106 — 2027-01-01 — The workers are checked every ten minutes

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:41 UTC.
- **Verbatim:**

  > change the check on workers into every 10 minutes instead of 5

- **Interpretation:** replaces the five minutes of L-004 and L-093. What happens at each check stays: an idle session gets its answer or its next task at once.
- **Enforced in:** a ten-minute job in the session of the leader, `CLAUDE.md`, `docs/AGENT_PLAYBOOK.md`.
- **Status:** active

### L-107 — 2027-01-01 — Built means tested, proven, and merged green on main

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 15:45 UTC.
- **Verbatim:**

  > So for you to consider you're doing your job correctly, once everything is built, it has to be tested, proven, and then merged in green on main. Otherwise, it's not built. So it has to be tested and proven, everything. We cannot keep on assuming stuff and then just once we wanna deploy a demo later when everything is done, we end up with many bugs. So it has to be that way.

- **Interpretation:**
  - A slice counts as built only when its tests pass, its story was walked in the running app on a real server with a real database, an independent reviewer approved that evidence, and it is merged with green checks. Until then every report calls it "not built".
  - Nothing is assumed: what was not run is written down as not proven.
  - Faults between modules are found while building, not at the end: one worker does nothing else than walk `main` as each party, again after every group of merges. A fault it finds comes before new slices.
  - The slices that were counted as finished before this rule are proven again in the same way.
- **Enforced in:** `CLAUDE.md` rule 4, `docs/AGENT_PLAYBOOK.md` §11, `docs/product/pending-builds.md`.
- **Status:** active

### L-108 — 2027-01-02 — The handover is updated every 30 minutes, confirmed

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 02:43 UTC.
- **Verbatim:**

  > From now on, update the repo handover every 30 minutes

- **Interpretation:** confirms L-067. The one-off task for the second half of the hour, which the owner had declined on 1 January, is replaced by a fixed second time, so that an update happens twice in every hour.
- **Enforced in:** two scheduled tasks of the leader's session (about :13 and :43), `docs/HANDOVER.md`, `docs/CHAT_HISTORY.md`.
- **Status:** active

### L-109 — 2027-01-02 — Everything is in step with GitHub

- **Source:** chat, session `session_01VEtrwmD8H1mTM4H1yxdRJH`, about 02:50 UTC.
- **Verbatim:**

  > Of course everything need to be in sync with github

- **Interpretation:** the answer to the question of 02:45, whether the handover may be saved on a branch of its own so that it reaches GitHub every 30 minutes. Yes, and it holds for all work of the leader: nothing waits on one machine because a package is being checked.
- **Enforced in:** the branches `claude/leader-handover` (handover, ledger, chat history) and `claude/p4-package-4` (the package being joined), `docs/HANDOVER.md`.
- **Status:** active
