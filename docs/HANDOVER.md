# Handover

**Last updated:** 2026-12-23, 18:16 UTC. The leader is `session_01MHFn2pmJyvNikjPxyrMQCK`, on a new account. The audit (L-068) is read in full; its fixes run beside the interrupted work: see Active work. Everything you need is in the repository: this page, `docs/LEDGER.md` (L-001 to L-093), `docs/CHAT_HISTORY.md` (what the owner and the leader said, with every promise), `docs/design/RULINGS.md` (§1 to §33), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. It is brought up to date
every 30 minutes and is detailed on purpose (L-067). The conversation with the
owner is in `docs/CHAT_HISTORY.md`, and older history is in git and the ledger.

## Situation

### The product

- **What it is.** "MubinFlow - Projects" (L-082, before that "MubinFlow - Project Management"): a UAE construction project-management platform, meant to be the only tool a site needs. Each client gets its own copy and its own installation (L-059).
- **Parties.** The host is the investor or developer, or a consultant. Every other party is a guest organisation inside the host's tenant (L-043, L-045). Construction only: no real-estate sales, no escrow (L-055). Scope ends at handover (L-042, L-049).
- **Where to start.** Read `docs/product/VISION.md`, then the whole ledger.

### The owner never wants to repeat an answer (L-056)

- Read `docs/LEDGER.md` end to end and `docs/CHAT_HISTORY.md` before asking the owner anything. Ask only business questions the ledger does not answer, in plain words, with options and a recommendation.
- Today every owner question is answered. The newest answers are L-055, L-057 and L-059 to L-064:
  - no shared server: every client gets its own copy of the master repository and its own installation (L-059, which replaces the shared server in L-055). The master holds every feature, and each copy is private, named after the client and trimmed to fit (L-060);
  - three portals: client, main consultant, main contractor. Subcontractors and labourers have no login (L-061);
  - the client and the consultant do not see the amount of the contractor's payment claims, only their status and delays (L-062);
  - Alexandria is the Arabic typeface, in the app and in documents, and every bundled font must be free for commercial use (L-063);
  - every installation includes the free virus scanner, on the server it already has; nothing paid, and the owner is asked again if a client's server is too small (L-064);
  - escrow is out of scope;
  - only a consultant may start a chat with the client side, and the client side may message anyone;
  - where the AI model runs does not matter;
  - the client and consultant never see subcontractor money;
  - attendance keeps its base in R1, with device-brand adapters later through each site's own system API;
  - AI hints need no human co-signer, and must be sharper than the best engineer;
  - staff documents have no human checker: the agent checks each upload against its attachment and writes a note, never a block.
- RULINGS §8 and §10 turn these into technical rules.

### The owner's preferences

- Top engineering standards, with organised, easily debugged code (L-012).
- Agents run in parallel, with the model matched to task complexity: 10 to 20 workers (L-029, L-054).
- The owner does not want to click approvals. Avoid commands and tools that ask for one, and tell the workers.
- Designs must never look machine-made, and quality is well above "it works".
- A worker counts as running only after its log shows a real start. The owner was once told a wrong number.
- The leader decides every technical question and merges green, reviewed PRs without asking (L-001, L-005, L-007).
- Plain language when talking to the owner.

### Phases (`docs/ROADMAP.md`)

- Phase 0 is done.
- Phase 1 (R1 scope) is signed off (L-052) and closing: all coverage gaps are designed, and only the seed (`NO_DEMO`) gaps remain. See `docs/product/r1-coverage.md`.
- Phases 2 and 3 (architecture, platform core) are mostly on main.
- Phases 4 and 5 (the R1 module build) started with wave 0 and wave 1 of `docs/product/r1-build-plan.md`.

### On main (as of the merge of #467)

- **Specs, upgrades and the sign-off.**
  - Specs 01 to 07 and the v2 party model (`docs/product/PARTIES.md`).
  - Upgrades U-38 to U-100, and `docs/product/r1-scope-signoff.md`.
  - The R1 coverage matrix and the R1 build plan.
- **ADRs and conventions.**
  - ADR-0001 to ADR-0020, with amendments to ADR-0005, 0007, 0008, 0010 and 0018.
  - API conventions in `docs/api/conventions.md`.
- **Designs** for every R1 module are in `docs/design/`. The index is the R1 coverage matrix. Contracts are in `docs/design/contracts-minimal.md`.
- **Code: API core.** Policy service, scope platform (`withScope`, table-class fitness rules), outbox with consumers and the dead-letter queue, idempotency store, `NumberingService`, attachments slice 1, redaction, and observability slices 1 and 2.
- **Code: device attendance slice 1** (#132, migration 0010).
- **Code: approval and workflow engine slice 1** (#134, migration 0011) and its hardening (#185, migration 0014).
- **Code: person data keys and column encryption** (#162, migration 0013). The `destroy` fix came with #161.
- **Code: notification registry and tables** (#195, migration 0015), and the event relay and worker as processes (#191).
- **Code: authority rule data and generator** (#157, migration 0012), and the document control and quality skeletons (#155).
- **Batch A:** a startup guard and safe transactions (#176), one source for database roles (#170), isolation fitness rules (#173), attendance fixes (#171, #178), upload integrity (#175), the permission catalogue with own-organisation limits (#149, #182, #188, #199), and CI that builds, scans and starts the images we ship (#172, #174, #192).
- **Code: `@pm/signature-core`** (#148, #183).
- **Code: `@pm/progress`** (#150). The progress API slice adds the `PROGRESS_*` codes to the catalogue.
- **Code: web.** The web frame with the MubinFlow theme (#97, #119), the Render and Neon demo and the Helm chart.
- **Code: `@pm/forms`** (#156), the P-HOT module registry and navigation scopes (#146), the P-MIG draft-migration lane and renumber script (#152), and `@pm/charts` with the widget frame (#153).
- **Code: safer uploads** (#200, migration 0016): a separate upload identity, an orphan sweep and limits on concurrent completions.
- **Code: money guard and working calendar** (#154, migration 0017). Every new writable text column is declared in `TEXT_COLUMN_DECLARATIONS`.
- **Code: browser sign-in and sessions, slice 1** (#198, migration 0018).
- **Code: party catalogue v2** (#161, migration 0019): 22 company types, record-only companies have no login.
- **Code: the client folder** (#212): name, logo, theme and labels of a client's copy.
- **Design: releases, client copies and upgrades** (#203), and the web design of document control with mock-ups (#209).
- **Code: notification planner** (#205, migration 0020).
- **Code: module switch, API half** (#211): a module can be switched off per installation.
- **Code: PDF/A renderer, templates and port** (#196).
- **Code: record grants** (#158, migration 0021): the database decides per record which company sees it.
- **Code: document numbers** (#201, migration 0022): patterns per project and a register of issued numbers.
- **Code: policy and API description** (#223): `dimensions: 'none'` resolvers are on an allow-list, and every route is described in `apps/api/src/api-routes.ts`.
- **Code: module switch, web half** (#232), **forms compiler and validator** (#234), and the **managed key store, part 1** (#225).
- **Code: background services** (#249, replaces #208): the event relay and the worker ship as images and in Helm (no compose file runs the API, the relay or the worker yet), and the process's own passwords never reach a log line. Runbook: `docs/runbooks/background-processes.md`.
- **Code: notification feed and unread count** (#224), and **workflow timers as private as their instance** (#206, migration 0023).
- **Code: permissions** (#237, #247): the catalogue follow-up, and each party type narrowed against its class.
- **Code: one client per installation** (#214, migration 0024): a second tenant stops the processes.
- **Code: only an active party writes shared records** (#227, migration 0025).
- **Code: staff document catalogue** (#240, migration 0026): which document each role needs, and which ones block.
- **Code: named-worker guard** (#260): a fitness test keeps names from the client and the consultant. Design: `docs/design/named-people-privacy.md`.
- **Code: sign-in slice 2a** (#218), **document render checks** (#233) and the **LEVEL and YYYY number tokens** (#252).
- **Code: key store, part 2** (#248): compose, Helm, restore and runbook.
- **Code: client, release and commit on every log line** (#257, replaces #210).
- **Code: attachments slice 2** (#226, migration 0027): hashing, scan states, downloads and the sweepers.
- **Code: progress claims and verification** (#244, migration 0028).
- **Code: sign-in slice 2b** (#258, #269): the project picker, own-data routes and the project code.
- **Code: the web on the real sign-in** (#270): the browser holds only a session cookie, and the menu follows the project's permissions.
- **Code: the stamped submittal review sheet** (#256), and safe handling of oversized pictures (#273).
- **Code: observability slice 4** (#267).
- **Code: timers that lost access** (#250, migration 0029) and **seal keys** (#261, migration 0030).
- **Code: site blockers** (#243, migration 0031): a register every party on the project shares.
- **Code: site settings and weather** (#235, migration 0032).
- **Code: markup, review comments and stamps, the rules** (#274), design in `docs/design/markup-and-stamps.md`.
- **Code: consumers with effects outside the database** (#283), for files and email. Design: `docs/design/document-jobs.md`.
- **Code: clean-up after the web sign-in** (#278, #279).
- **Code: form templates** (#246, migration 0033): storage and versions, no routes yet.
- **Code: project stage and stage gate** (#254, migration 0034). A test scenario that records progress or raises blockers needs its project in construction.
- **Code: sign-in slice 2e-1** (#272, #288): sessions are checked again with the identity provider, which can also end them. Gap G-4 (files through the browser session) is closed.
- **Code: one job scheduler, the orphan sweep and the republish command** (#289). The sweep only counts until an operator switches deletion on, and needs its own storage login. Runbook: `docs/runbooks/background-processes.md`.
- **Code: stage routes, guard G1 and the opening of a tender** (#263, #271, migration 0036), with the mark that a consultant hosts the project.
- **Code: the step decision route** (#284). Idempotency requests take a `scope` that names the acting company.
- **Code: a removed party loses its grants and work items** (#253, migration 0035). A company that is the only originator of a record hands its records over first.
- **Code: step-up** (#291): a person signs in again before a sensitive step, and the evidence goes to the audit chain. The "Confirm it's you" dialog on the web is on main too (#294).
- **Code: the step reviewer's grant and the parts of a shared record** (#268, migration 0037).
- **Code: blocker life cycle, discipline and notices** (#286, migration 0038).
- **Code: the site roster and its routes** (#266, migrations 0039 and 0040), with a headcount that names nobody. #296 corrects which counts may be shown.
- **Code: meetings and invitations** (#281, migration 0041), without screens.
- **Code: the contract register** (#228, migration 0042). Its routes are on main (#293). There are no screens yet.
- **Code: files of a shared record** (#277, migration 0043).
- **Code: key store, part 3** (#262, migration 0044): escrow, backups and the alert for a sealed store. The set-up has never run on a real server cluster.
- **Code: drawing on a PDF** (#285): the compositor that puts stamps and markup on a copy, without routes.
- **Code: the step hooks of the approval engine** (#309, migration 0046): record hooks, the module registry and maker-checker rules that hold across cycles and restarts. The migration fills existing steps and stops with a hint when an earlier cycle cannot be settled.
- **Code: five slices in one pull request** (#312, which replaces #296, #301, #304, #275 and #264): the headcount rule (0047), company roles and company routes, read side (0048), who answers for which trade or area (0049), the live progress overview (0050), staff document routes and seeding (0051).
- **Code: signing, the base** (#282, migration 0045): challenge, evidence and verification. Nothing signs yet: the commit service is M03-4a.
- **Code: who may move a project's stage** (#316): a party ceiling for `project_stage`. Only the client's side, or the lead consultant that hosts the project, administers a stage.
- **Code: the drawing register** (#306, migration 0052) and its **screens** (#280): find a drawing, open it, read or save it. A shop or as-built drawing is published only once the port `DRAWING_APPROVAL` says so; it stays closed until the submittals answer it.
- **Code: four slices in one pull request** (#320, which replaces #310, #313, #303 and #308): the signing service (0053), the comment of a decision (0054), the canonical copy of an uploaded PDF (0055) and the completion date of a contract (0056). The signing service and the copy job are not called by anything yet.
- **Code: progress is recorded on a contractor's own packages only** (#321).
- **Code: form templates and versions, API** (#299, in #327), and **the staff document lists and settings for people who really sign in** (#319, in #327). This closes the known gap of #312.
- **Code: the canonical copy job runs in the worker** (#324): the `canonicalCopy` flag, the check `canonicalCopyReadiness`, and a storage login of its own. An installation now needs a fourth storage identity (`infra/storage/document-policy.json`), and the worker needs 1280 Mi of memory.
- **Code: a drawing file opened by a suspended company leaves an audit record** (#329), and a test asks the same of every route that answers with a file link.
- **Demo seed of the contracts** (#331): fifteen contracts with parties and values. No route or script calls it yet. The future seed runner must refuse any installation that is not marked a demo. To follow: a test that checks the seeded parties, forms and bases against the design.
- **Code: seven slices in one pull request** (#337): planned progress (0057), submittals with revisions and review (0058), accepting an invitation by signing in (0059), subcontract tender S-1 (0060), words for copy failures and asking again (0061), the timers of the approval engine as a job of the worker (0062), and three site checklists in the seed. The role script runs again on every installation before this migration: `pm_timer` gets a login, `pm_tender_party` is new.
- **Code: attendance events** (#339, migration 0063): every swipe becomes an event that the company of the worker reads by name and the company that runs the gate reads without a name. An event that belongs to no company on the project is kept and read by nobody (RULINGS §30).
- **Code: drawings for a company that joins** (#342): an outbox consumer gives it the published drawings, one drawing per transaction. No notice to the recipient and no screen yet.
- **Code: the first administrator** (#341, merged through the leader's branch, migration 0064): a command gives an empty installation its company and invites its first administrator. Runbook: `docs/runbooks/first-administrator.md`. Every installation runs the role script again before this migration.
- **Code: meeting series** (#353, replaces #346, migration 0065): a meeting that was moved is not generated a second time, and a series can be ended with a reason.
- **Code: safer operation** (#352, in #353): production refuses a database or Valkey address without verified TLS unless the operator opts out per server, the API gets no mail settings, and Dependabot covers npm and pip.
- **Code: submittals after the answer** (#349): a new revision of a returned submittal, recall and withdrawal, and the drawing number and canonical copy checked when it is sent.
- **Code: faults of the audit in the web app** (#351). Later: after a session that ran out, the server itself decides that the password is asked again.
- **Code: readable traces, a clean stop without a collector, Arabic titles** (#374).
- **Code: signed list cursors** (#340), used by the progress node list and the attendance list.
- **Code: attendance typed by hand** (#347, in #361, migration 0066): an entry with a reason, a second person who confirms it, a review queue and corrections, of which an event has at most one confirmed. A file on an entry is not possible yet: it needs an attachable record type of its own.
- **Code: seventeen reviewed changes in one pull request** (#377, migrations 0067 to 0075). The role script runs again on every installation before them.
  - Fixes of the audit: number patterns and holidays (#357), event recovery, retention and metrics (#368), notices of a review step (#355), money guard and person keys (#354), files of drafts (#358), attendance devices (#356), stuck review steps (#350), changes of a site blocker (#382), demo data (#373), lists, errors and paging (#371, #384), documents (#370), tests and settings (#372).
  - The first demo story: the submittal screens (#325), the list of work packages (#376) and the signing route (#328). `signatureRequired` is switched on by #386, in the next bundle.
  - HR officer and timekeeper as company roles (#345), which unblocks the staff-document routes.
  - The regulation reference of the owner in `docs/product/source/regulations/` (L-071, L-072).
- **Code: eight reviewed changes in one pull request** (#400, migrations 0077 to 0080): installation lists (#379), the virus scanner (#369), integrity of the workflow tables (#391), notices of meetings (#392), submittals after the answer (#383), follow-ups of signing (#388), the picker (#394) and the example drawings (#407). #393 before it: the daily check of the audit chain (0076), rule data of the emirates and the official research.
- **Code: the first demo story** (#444, migration 0081): the signing screen (#386) and a chain that asks the consultant for a signature, the bell and updates (#410), the stored review sheet (#375), the stamp on a strip below the drawing (#387), My Work (#414, #418), and the design of CAD to PDF and printing on site (#417). A tenant that holds the product's own chain gets the new one at its next submit; a chain it published itself stays.
- **Code: marks and notes on a submittal, and the new project page** (#452, migration 0082): the server side of marks and review comments, sealed by the decision (#406), and the project page as an overview, the frame and the name "MubinFlow - Projects" (#408). The drawing tools on the screen are #415. A signature does not cover the marks yet.
- **Code: the dates of a review and of a resubmission** (#460, migration 0083): the consultant names the day to send again, My Work lists what came back, and the renderer is in the Helm chart. Before its next upgrade a production installation needs a Secret for `renderer.credentialsSecretRef`.
- **Code: the first demo story on a real server** (#463, carries #397): a browser walks it in CI from the sign-in to the stamped answer, with nothing skipped.
- **Design: people screens** (#259): My Work, staff documents and attendance, `docs/design/people-web.md`.
- **Design: site screens** (#221, #239): daily report, inspections, NCR, site registers and the offline conflict screen, with mock-ups.
- **Code: a published drawing is given to a company that came later** (#335), API only: no screen and no notice to the recipient yet.
- **Demo seed** wave 2 so far: responsibilities and emergency contacts (#231), stamps and transmittals (#236), specification sections and the delivery log (#242), the calendar records (#276).
- **Demo seed** wave 1 (#144), record-only companies and a checked script of the 17 stories (#219).
- **Code: the bundle of #467** (0084): the areas of the demo as example data, only in a build with the profile `demo`; the Daylight look for the whole app; marks, comments and a signed seal on a submittal's sheets; `copy` readers of submittals for the client side and the main consultants; the date to send again on record, stamp and sheet; Home at the project and My Work at `/my-work`.

### CI

- Eight required checks on `main`: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build`. The ruleset already requires all eight.
- The tests run in four parallel parts (`test-parts` in `ci.yml`, since #312). `test` is the required check and fails unless every part succeeded. When a part comes near its 20 minutes, add a shard; do not raise the limit.
- Docs-only PRs skip CodeQL and web e2e.
- Run `make check` locally.

## Background

### Rules of work

- These live in `CLAUDE.md`, `docs/AGENT_PLAYBOOK.md` and the ledger.
- Phases are planned in `docs/ROADMAP.md`.
- Workers are Haiku or Sonnet, briefed with the playbook template and checked about every 5 minutes.
- Every PR gets one independent Sonnet reviewer (playbook §9) and merges on `VERDICT: MERGE` plus green CI.
- Each new owner instruction is appended verbatim to the ledger in the same PR as its work.
- Each new technical ruling goes into `docs/design/RULINGS.md`, which is binding and is never reopened.

### Architecture

- **Stack.** A TypeScript modular monolith (ADR-0004): NestJS on Fastify, PostgreSQL with FORCE RLS and Drizzle, BullMQ on Valkey, Keycloak, and object storage behind the S3 API, with React and Vite for the web and Expo for mobile.
- **Tenancy.** Tenancy and party scope follow ADR-0005 and its amendments. The table classes TEN, WSH, GRT, PRV, CON and TND are in RULINGS §2, and definer functions follow R10 (RULINGS §3).
- **Hosting.**
  - Production is one installation per client, in the UAE (L-059, RULINGS §13).
  - The demo runs on Render and Neon with synthetic data.
  - The code stays portable (ADR-0012, Helm chart), so each client can choose its host.
- **Other ADRs.** The outbox is ADR-0013, the approval engine ADR-0014, notifications ADR-0015, search ADR-0016, document generation ADR-0017, observability ADR-0018, backup and lifecycle ADR-0019, and chat ADR-0020.

### Leader tooling (all in the repository)

- `scripts/leader/ci_status.sh N...` gives the required-check summary per PR.
- The merge, mark-ready, worker and review commands, and the reviewer brief, are in `docs/AGENT_PLAYBOOK.md` §9.
- Skills worth loading:
  - `platform-skills:github-actions` and `platform-skills:zizmor` for CI;
  - `soundcheck:*` and `backend-design:*` for security and backend;
  - `ui-consistency:*` and `web-vitals-auditor:*` for the web;
  - `doc-authoring-skills:write-adr` for ADRs;
  - `claude-api` for AI work.

### Environment quirks

- A plugin hook blocks any Bash command containing the words "secret" or "credentials". Write such content with the Write and Edit tools.
- The GitHub proxy refuses branch-protection and branch-deletion calls. The owner's local session does those, from the brief `docs/research/local-session-brief.md` (L-027, L-028).
- Cloud sessions are capped at about 8 to 10 at once. A refused start stays pending, and an idle session that was refused does not try again by itself: a new `send_message` starts a new attempt. Check with `list_events` that it really started. In-process Agent workers with `isolation: worktree` fill the rest.
- A worker that uses `send_message` or `send_later` can stop at a permission prompt nobody answers. Workers report in a "Status for the leader" section at the top of their PR text instead, and the leader watches the PRs.
- A cloud worker reads a message only when its turn ends. One that runs `sleep` while it waits for CI reads nothing: tell every worker never to sleep, and send an urgent list with `priority: now`, which interrupts it.
- Messages to remote sessions can be lost. Confirm a brief arrived with `list_events` (kinds user and result), and resend it marked as a resend.
- A CI rerun reuses the old merge ref. After main moves, the PR must merge main and push.
- The tests of `platform/documents/overlay` and of the demo sheets run in a cloud container after two steps: `apt-get install -y qpdf`, and Node 26 instead of the Node 22 of the machine: `npm install node-linux-x64@26.15.1` in a scratch folder, then put its `node_modules/node-linux-x64/bin` first in `PATH`. Then all 298 pass (23 December).
- The governance check keeps ADR numbers contiguous.
- **Docker works in cloud containers once it is started by hand:** `dockerd > /tmp/dockerd.log 2>&1 &`, wait 8 seconds. Build the packages first (`pnpm -r --filter './packages/*' run build`), then `npx vitest run test/<file>` in `apps/api` runs the Testcontainers tests. `turbo` cannot spawn, so run package checks one at a time.
- Plugins ask for a set-up questionnaire when a session starts (Agent Archive, Socratic). Tell every worker to ignore it, or it waits for an answer.
- Work that is not pushed is lost with its machine. Every worker pushes at least every 30 minutes.
- Migrations are numbered in merge order, and the journal `when` must strictly increase (RULINGS §7). Main ends at **0084**. A PR keeps its migration in `apps/api/drizzle/drafts/` and gets its number at the merge with `scripts/renumber_migrations`.

### Sessions from the old accounts

Every session named `session_01VEt...` in this file or in a pull request is out of reach. Their work is what is on GitHub, nothing else.

## Assessment

### Risks

- **Scope.** R1 alone is about 140 module slices over six waves. The demo must be perfect (L-052). None of the 17 demo stories is clickable end to end yet. Document control is the critical path: six slices in a row, with signatures and the engine beside it.
- **Review is the bottleneck.** Workers finish faster than reviews clear. Run reviews in parallel, one Sonnet agent per PR.
- **Company isolation.** Clients are separated by having their own installations (L-059). The companies inside one installation are separated only by RLS, party scope and the fitness tests. Treat any RLS or definer finding as blocking.
- **Many client copies (L-059).** Each fix must reach every client copy. Copies that drift from the master make upgrades slow and risky. RULINGS §13 sets the rules, and the release and upgrade procedure must exist before the first client copy is made.
- **Government clients (L-030).** GOV-01 to GOV-25 in `docs/security/government-compliance.md` are unverified until that research is in (Recommendation 4). Government tenants keep AI features off until GOV-12 and GOV-21 are verified (RULINGS §8).
- **Rule packs.** The payroll, WPS, VAT and corporate-tax rule packs need professional review before go-live (ADR-0006).
- **Counsel questions.** PDPL erasure against the 10-year audit log, and the staff-document count threshold.
- **Government progress report (L-025).** It has no owner template.

### Open owner actions

1. When the demo goes live: create Render, Neon and Cloudflare accounts with billing. An agent follows `docs/deployment/demo-render-neon.md`.
2. Nothing to paste any more. The official sites answer the cloud sessions since 23 December, so the leader does parts A and B of `docs/research/local-session-brief.md`. What stays for a session with admin rights is part C (old branches, scan settings), which is not urgent.

3. Before the first client installation: the leader tells the owner from which server size on the virus scanner costs nothing extra (L-064).

No business question is open. A client that owns its main contractor gets the view of the contractor's money programmed in its own copy when it buys; for everybody else it stays hidden (L-092).

## Recommendation

**Target of the owner: 24 December (L-073), to show the app to a client (L-075).** The owner said yes to the demo on Render alone, up to 50 USD a month, once it is fully ready (L-079, L-081). Nobody types a password in it (L-080). The assistant stays off. Everything is filled with invented data (L-081). Freeze: 23 December, 20:00 UTC, then online and a rehearsal. Three parts:

1. **The real story:** #386, #410, #375, #387, #409, #397, then #408, #406 with #415, `claude/p4-demo-entry` (sign-in by a card for each person, behind a private link) and #399 with `claude/p4-demo-data`.
2. **The showcase:** read-only pages in the demo build only, for the areas that have no API yet, each with a quiet "Preview" mark. The binding brief is in the text of #400, later in `docs/design/demo-showcase.md`. The table "Showcase" below says who builds what.
3. **Online:** the leader creates the services on Render, in the empty project made for it, touching nothing else in that account.

**The first demo story goes before everything else** (leader, 22 December): a consultant reviews a drawing, stamps it and sends it back. The owner looked at the repository and found little to click. Give a free worker the next piece of this path first. What is left, in order:

| Step | Where |
| --- | --- |
| Drawing register, API and screens | on main |
| Submittals: send for review, then the review | on main |
| Submittal screens (M02-12b) | on main (#325), with the picker of work packages (#394) |
| Canonical copy, then the stamped file | the copy is on main and runs; the stamp on it is #387 |
| Signing a decision | the service and the route are on main; the screen is #386, in the next bundle |
| Stored review sheet, timers job | timers: on main; review sheet: #375 |

1. **Clear the PR queue** in the table below, one migration at a time. The order and the steps are in "Order of the migration numbers".
2. **Finish the owner decisions in code.** The designs are done (#186, #193). What is left: the demo seed (its row), and the record-only slice L61-RECORD in the build plan. Before the money modules (R2) are planned, ask the owner one question: may the client's own cost consultant see the contract total? Until then no consultant sees it.
3. **Keep the build moving** (L-054) with the next slices from `docs/product/r1-build-plan.md`:
   - P-CON-2, after #228;
   - P-ENG2, after the timer family;
   - the M02 document-control chain, the critical path to the stamped review demo (see the path above);
   - M11-4a roster, then M10-2a. Design first how the database, not only the permission, keeps named people and statuses from a consultant or client host, and the counts route by trade and company (RULINGS §14);
   - the wave 1 module that has no worker yet: M14-1a tender;
   - the rest of the tooling of #203, before the first client signs (RULINGS §13);
   - observability slice 4: the route-class hook, pg pool and runtime metrics, and pino correlation;
   - seed wave 2: what is left are the records in `docs/design/dashboards-and-reports.md` §11.8;

   Every module slice ships its demo seed and an end-to-end test of its demo story.
4. **Official pages and attendance systems.** The answers are in #381 (`docs/research/local-verification-2026-12.md`), approved, and folded into the compliance, hosting and attendance documents. Left: pick the UAE production host. Main points: a Dubai government client needs a host certified by DESC; Abu Dhabi and the federal side are not settled; AI stays off for government clients unless they agree in writing; no device brand can send to our route directly, each needs a small gateway.
5. **Device attendance follow-ups** (non-blocking). The two isolation findings and the HTTP-level tests are done (#171, #178). Left, unless the code shows otherwise:
   - unsafe-number forms in the strict JSON parser;
   - test-vector cleanups;
   - the two #132 findings listed in #162's description, item 8.

   Also check the CodeQL "remote property injection" alert on `apps/api/src/modules/attendance-devices/strict-json.ts`. The code uses `Object.fromEntries`, so dismiss the alert as a false positive with that reason, or add a null-prototype guard and a test.
6. **Review notes from the merged #143, #146, #152, #153 and #155** (non-blocking, give them to the next slice that touches the area):
   - #146: assert the attendance tables in `table-classes.test.ts`. `AuthSessionModule` (#198) goes into `MODULES`, or into `DYNAMIC_MODULES` with a reason. The first project module must add a way into a project, since project nav entries show only when the URL names one.
   - #152: add a CI guard that fails on `--diff-filter=MDR` for numbered migrations, snapshots and existing journal entries. Make the renumber script write the snapshot and journal to temp files before renaming.
   - #143: the test pinning the default `onDropped` as a no-op asserts little. Slice 3b (#160) replaces it. A client can put an IP in `Host`, and it is exported as `server.address` on inbound spans. It is the client's own value, so this is accepted.
   - #160 (observability slice 3b): `isAllowedSegment` in `span-name.ts` still accepts letter-first raw ids such as `user_12345678`. Reject segments containing four or more digits in a row, with a test. Also assert that the `pm.telemetry.export_failures` point carries only `pm.telemetry.signal`.
   - #155: add `PRICING_NOT_AVAILABLE` to the code-ownership disjointness test when the commercial module lands. The inspections repository slice must use `inspectionVisibilityWithin`, or the equivalent SQL AND with `canView` and `withScope`.
   - #153: in M09-5b, add a `createChartFormatters` test under `TZ=America/Los_Angeles`, the named lazy-chunk budget (60 KB gzip at most) and the route axe test. Throw `CHART_NO_CAPTION` on a blank caption, decide on bps or percent for `SCurveChart`, check that the forecast date is after the last actual, and check that bar category ids are unique.
7. **Other follow-ups:**
   - **Forms fuzz test (from the #181 review):** set `endOnFailure: true` on the long-input run in `hostile.test.ts`, because shrinking a failure there can take minutes. A test timeout cannot interrupt synchronous code, so only the CI job limit stops a true hang.
   - #163 notes: caps are enforced only in `parseExprLimits`. Brand `ExprLimits`, or have `parse()` assert the caps. `grandtotal` in all lower case is not caught by the M09-1 total rule.
   - **Permissions (from the #149 review):** the NCR module itself enforces who may decide a cost (the contract's employer, or the subcontractor's appointer), because the grant has no organisation limit. Submittal routes always pass `workflow.openStep` and refuse when no step is open. The record-only slice also removes `stamp:apply` from any role a subcontractor could hold, `site_engineer` included. The attachment denial log (`logWriteDenied`) should fall back to the record ID when a loader omits the resource ID.
   - **Database and engine (from the #176 and #134 reviews):** `TransactionRolledBackError.cause` should record only errors that carry a SQLSTATE. Add `pm_timer` to `RUNTIME_ROLES` in `isolation-fitness.ts` when it gets a login.
   - **Record-only employers (from the #182 and #139 reviews):** `owner_org_id` is defined as the employing organisation, but for a record-only employer the main contractor owns the records. The expiry rows of the staff-document design must name the main contractor's members as recipients. row security on PRV tables keys on `owner_org_id`, so the record-only slice must decide how the main contractor reads and writes their people. The project expiry watch passes the caller's organisation as the list's owner.
   - **Attendance:** a `deviceId` that is not a UUID reaches the database query in `attendance-device.resource.ts`, because the resolver runs before the validation pipe. Validate it first and add a test.
   - **CodeQL "neutral":** it comes from a leftover configuration on `main`, not from a missing run. The clean-up is in Part C of `docs/research/local-session-brief.md`.
   - **Authority approvals (from the #157 review):** AA-2 stores `obtained_by_reason` for every pick by a person, moves a project to a newer rule pack only by an explicit, audited step, keeps old and new values readable for an auditor (the audit log keeps hashes), names the rule pack pin in the audit event, and lets the main contractor act for subcontractors (L-061). In AA-3 the waiver locks its row before it writes the audit event.
   - the domain-error 5xx detail for `CryptoError`;
   - the threat-model wording from ADR-0012;
   - the idempotency `Retry-After` and `params.currentRowVersion` items from #107.

## Active work

**The demo is live since 17:33 at `853e0159`**, all eleven parts, on Render. The main story passed on the real address at 17:51 (#483): a new submittal, the review with marks, the signature, the stamped drawing and the review sheet, and the pages of the developer and the Arabic ones. The 503 and 502 of 17:46 were the pause that `demo.py save` makes, not a fault. **Next: update 1, then the link to the owner.**

- **Update 1** is `claude/p4-demo-update-1`, made by `session_01MHFn2pu1LNWK8dqWKYK6yw` on `853e0159`: the photo-like building and the one-piece logo (`32532be0`, `97934b27`, `0c32b2b9`), the variations on the developer's home (`b12c454f`), all of `claude/sleepy-shannon-e06a37`; the repair of the big figures that touch at 1024 to 1300 px (one commit of `claude/p4-phone-fixes`, from the tester); and #496. Parts to deploy: web and Keycloak.
- The walk of the tester is complete (#483), and `demo.py reset` ran at 18:13: the test submittal is gone. After update 1: a short second look, then the link.
- The repair of the figures is `27e593b4`. The host session put everything on #504 and moves `claude/p4-demo-host-final` to it; then `render_up.py --only pm-demo-keycloak,pm-demo-web` deploys the two parts. A changed file of the start page needs a new name (`demo-2.css`): browsers keep the old one for 30 days.
- The leader deploys from the worktree `.claude/worktrees/deploy`; the steps are in the table of #454. The state file `~/.config/mubinflow-demo/state.json` lives only on the machine of the leader and is never committed. The demo costs about 4.17 USD a day while it is on: a scheduled task pauses it on 24 December at 21:47 in Dubai.
- Two lessons are in #496: Render does not read quotes in a start command (the live parts run the corrected commands, `claude/p4-demo-host-final` still has the old ones, so merge #496 before the next deployment), and the file store answers 502 for some seconds after its start.
- `demo.py reset` returns to the state saved at 17:46.
- **For the presenter:** a laptop or a screen of 1440 px is best. Print the saved stamped drawing, not the page itself.

**The next bundle for `main`** is being joined since 17:51 by an agent of the leader, local branch `next-bundle-1` on top of `claude/sleepy-shannon-e06a37`: #426 (with #385, #390), #413 (with #396, #401), #412 (with #398, #402), #405 (with #403), #404 (with #395), #489 (with #482), #481 (with #464) and #479, numbers from 0085. #488 goes to `main` first: it holds the hosted demo and is ready, its checks run.

**The head of the showing is the newest commit of `claude/p4-demo-host-final`** (`853e0159`, frozen at 16:47). `9a702e7e` before it was green in all of CI and passed the whole gate, the story of three parties and the crawl of about 2,700 pages; on top come only repairs of the bar on a tablet and of Back after signing out. Before that: `9a702e7e` (16:27), on `claude/p4-demo-host-final` (#454). On top of `a5d2954c` it holds one commit: code B asks for its comments before it is signed, and the guard on scoped transactions knows `demo-host/seed-records.ts`. On `a5d2954c` the rehearsal passed `up`, `check`, `data`, `age`, `save`, `reset`, `off` and `on`; CI failed there in one shard (that guard). On `9a702e7e` run now: CI, a short repeat of the rehearsal, the signing by the tester (#483) and the last review. Open: two submittals due on 1 January in the stand-in of the tester; the host session checks it on the real set-up. New since `5ee880e8`: the progress figures (#475 at `7e5b43c7`, its corrections read by the leader), the product name on the sign-in pages, two sentences on Home, and two test files that failed in CI (`render-blueprint-config`, `submittal-demo`; the second had fallen back to an older version when `main` was joined, everything else was compared and nothing is lost). Running on it: CI, the rehearsal from an empty stack, the story by card for three parties (#483), the last review. The demo goes online when all four pass.

**#467 is on main** since 15:38 as `1cf4c26b` (the same tree as `2b3907a4`), with 0084: every area of the demo, the look of the owner, marks on submittals and their readers, the date to send again, Home at the project. Contained and closed: #415, #457 up to `1b8b0e73`, #458, #459, #466, #474, #476. The last content, `c22e593a` of #488 (fixed contract dates, tests that hold on the coming days, 1,940 web tests green), is joined into `claude/p4-demo-host-final` (#454) at `5ee880e8` since 15:51. **#454 holds everything now**: its CI, the gate and the reviewer run on it, and it alone is merged; then close #488. #475 may still join until 16:12, only with a MERGE. Every request of `scripts/demo/render_up.py` was checked against the OpenAPI file Render publishes (`api-docs.render.com/openapi/render-public-api-1.json`): all valid; nothing has been called yet. Found by the walks on the real stack: the quality area was switched off on the host (repaired, `dcf78069`), and an aged submittal showed two due dates (`age.sql`, being repaired since 15:39).

**The trial on Render (L-089).** It is allowed at any time within 50 USD a month, once everything passes on one head of `claude/p4-demo-host-final`: the rehearsal from an empty database, the story by card from sending to the stamped answer, every area for the three parties without a dead link, the reviewer's verdict on #454. Nothing is deployed yet. Every evening the demo is on, somebody has to run `demo.py off`: there is no automatic switch.

A branch that contains `28eb03df` takes main in two steps: `git merge -s ours c828b772` (the same tree as `28eb03df`), then `git merge origin/main`. Without the first step git reports conflicts that do not exist.

The same for `cf49a615` (the head of #393) and `2ca4e7ba`, for `d2d59bd6` (the head of #400) and `02314959`, for `6504d01f` (the head of #444) and `46e17088`, for `5beb5a73` (the head of #452) and `ef9a3cb9`, for `f5b54dcb` (the head of #453) and `5acccfd6`, for `289a68df` (the head of #460) and `99e2cb01`, and for `bce87226` (the head of #463) and `ce5f9d09`. Easier: merge `claude/sleepy-shannon-e06a37`, which has joined all of them, and for `2b3907a4` (the head of #467) and `1cf4c26b`.

This page and `docs/CHAT_HISTORY.md` are updated every 30 minutes (L-067, L-069). Two hourly scheduled tasks, at minute 13 and minute 43, remind the leader. A third job checks all sub sessions every five minutes (L-093); it exists only while the session of the leader runs. All three belong to the session of this leader: a new leader sets up its own.

**The reading of the audit (L-068) is finished** (23 December, 06:50). The fixes are not. Two passes read `main`, at 70164799 and at b38552ec. The leader compared about 214,000 lines with the text the agents were really shown; 324 lines in four files were missing, and the leader covered those. Not read: images, fonts, generated snapshots and the lock file, and the owner's blueprint. Of the generated mock-up pages only the visible text was read. The check skips lines of 25 characters or less.

No fault gives one company the data of another. The findings stay out of this repository until they are fixed (L-008). Their lists live on the machine of the leader: if that session is gone, use the fix pull requests below and the list of what is not started, and read an area again when it has neither.

| Fix branch | Area | Where it runs |
| --- | --- | --- |
| #369, #391, #392 | The virus scanner (0078), integrity rules of the workflow tables (0079), notices of meetings | On main with #400. Nobody has tried the scanner on a real ClamAV yet. Every installation runs the role script again and sets the scanner variables: a production worker refuses to start without them |
| #389 `claude/fix-audit-verification` | Daily verification of the audit chain, with anchors | **MERGE** at `b34d4624`, corrections read by the leader; in the next bundle as 0076. New login `pm_auditor`: every installation runs the role script again, sets `AUDIT_VERIFY_DATABASE_URL` and gives the anchors a locked bucket of their own. Open: the alert rules |

### Showcase, one worker for each area

All areas follow one page of facts, `docs/design/demo-tower-facts.md`: it wins wherever two areas disagree. The reviews found the areas good one by one and contradicting each other: 72, 80 or 140 flats, one transformer or two, summer weather in December. Joined and walked through in `claude/p4-showcase-all`, by an agent in the session of the leader.

| Branch | Area | Worker |
| --- | --- | --- |
| `claude/p4-showcase` | Foundation, then money | `session_01MHFn2rfy4vZYvZdqgkLkYx`. Money is in review |
| `claude/p4-showcase-people` | People, documents, attendance | `session_01MHFn2pbJDom5y5KujYqyVz`. FIX (#425), given out at 12:28; the review stands at the top of #428 |
| `claude/p4-showcase-authority` | Authority permits and inspections | `session_01MHFn2qNgUf643k1c9FGPfc`. Both areas done. Now `claude/p4-showcase-answers`: will the date hold, what will it cost in the end, and six findings of the tester (`docs/product/demo-acceptance.md` on `claude/p4-demo-acceptance`) |
| `claude/p4-showcase-materials` | Pictures for all areas, samples, deliveries, stock | `session_01MHFn2qMdDoBkY2wWhjDio1`. FIX given out at 11:46 (#424) |
| `claude/p4-demo-drawings-mep` | About 30 sheets of every building system, the drawings and submittals of seed file 03 | approved (#438, `8d425131`). The session `session_01MHFn2tte7imLPxQEuHDC5q` now draws the tower floor by floor and eight site pictures on `claude/p4-showcase-site-pictures` |
| #462 `claude/p4-demo-script` (#456 is the same branch) | The script for the owner at the showing, `docs/runbooks/demo-presenter.md` | written; it has to be walked again with the stamp and the marks, on the final head. The client is "they" in every sentence. |
| #448 `claude/p4-showcase-systems` | Specified against submitted for 33 systems and 303 clauses (L-083), a real package, `@pm/spec-compare` | joined, in #467 |
| #430 `claude/p4-dubai-gaps` | What is missing against how a project runs in Dubai (U-101 to U-110), and the design of L-083 | written, the decisions of the leader are being added |
| `claude/p4-showcase-chat` | The preview of the chat | **MERGE** at 33a6b95e (#443) |
| `claude/p4-showcase-quality-safety`, `-site`, `-communication` | Quality and safety; programme, progress, daily reports; RFIs, letters, decisions, handover | agents in the session of the leader. #427 approved, small points; #429 seven points; #437 FIX (eight points: old dates of an action are kept, no action twice) given out at 12:28 |

Paused for it, with everything pushed: #348, #385, #390, `claude/p4-install-structure`, #396, #401, #413, #403, #405, #411, the printing and the conversion of #417. The sessions of #348, #396 and #403 are archived, because the cloud limit is about 11 at once: unarchive one to go on with it, and tell it first that its last message about the showcase is done by somebody else.

Every fix of the audit is given out. What stays small and open: the rescan of stored files counts a programming error as "cannot be written" and logs no cause (it must log it and tell the two apart); a host that holds no record of a client-hosted project cannot reassign a step (404); a test that the relay process passes `purge` and `queueStats`; before slice T-5, `TenderSeal.open` has no way to read `ciphertext` and `wrapped_dek`; retention of tenant events after a client leaves, the unused `worker_document:verify`, and the notes in the rows above.

### Order of the migration numbers

Main ends at **0084**; the next free number is 0085. A numbered migration is named after its slice (`0058_m02_4a`), because its tests look it up by that name.

How a number is taken, by the worker or by the leader:

1. Merge main into the branch.
2. Run `scripts/renumber_migrations <slice>`, without `--name`. If it says that drizzle-kit wrote nothing, build the workspace packages first; they are stale.
3. Run the journal and draft checks and the tests of the files the merge touched. CI runs the whole suite.
4. The leader reads the merge with `git show --remerge-diff` and merges on green.

When a worker is refused a machine, the leader may merge the approved branch into its own branch, number it there and open its own pull request, as with #309, #312 and #320. Several approved branches can go together: merge them one after the other, commit after each renumber, have the conflicts reviewed, and tell every worker not to number.

**Trap:** a test that injects a principal with roles proves nothing about a real session. Every new route needs one test through `SessionPrincipalSource`.

**Trap:** `workflow-engine.backfill.integration.test.ts` skips drafts. A new NOT NULL column on a table that already has rows fails only once the migration is numbered. Fill the rows in the migration.

### Pull request queue

Status words:

| Status | Meaning |
| --- | --- |
| MERGE | Approved; merge on green at the reviewed head |
| FIX | Fix list sent to the worker; the leader reads only those items after the push |
| REVIEW | No verdict yet; run one independent reviewer |
| DRAFT | The worker is still building |

| PR / branch | Slice | Status | What is left |
| --- | --- | --- | --- |
| Drawings for a company that joins, next | none | to do | A notice to the recipient, and the screen, which needs `actions` and a read of the companies that lack a revision. |
| Submittals after the answer (0080, on main) | A limit to remember | - | Once somebody has submitted on this release, an installation cannot go back to an older one. |
| #458 `claude/p4-submittal-readers` | The client side and the main consultants read the submittals of the project | **MERGE** at `1d1b3ab5`, in #467 as 0084 | Open in the app: a contractor's own check has no due date, and a recalled new round brings the old returned item back as overdue. |
| #459 `claude/p4-stamp-dates` | The date to send again, the dates of the review and the real role on the stamp and the sheet (L-083) | **MERGE** at `fd948d13`, in #467 | The race of a recall and a decision is settled: only one wins; the test accepts both legal orders (#469). |
| `claude/p4-send-to-subcontractor` | The contractor sends the answer with its documents to a subcontractor by email (L-083) | being built, session `session_01MHFn2tEuV8x2kN3Z46h9Jw` | The mail transport is a port, off by default. |
| `claude/p4-rfi-api` | M02-9a, requests for information, API | being built, session `session_01MHFn2qJuksBajxorkUkvid` | Then the screens. |
| #475 `claude/p4-demo-progress` (`6d17a0e6`), #484 `claude/p4-home-followups` (`8670fc90`) | Real progress on the project page; two small corrections of Home | #475: joined in the showing at `7e5b43c7`. #484: REVIEW since 16:06 by `session_01MHFn2tEuV8x2kN3Z46h9Jw` | Session `session_01MHFn2qqs6Eykhpq9iknZXM` goes on with the organisation chart (`claude/p4-organisation-chart`). |
| Submittals, later | none | to do | A due date for the review: 14 calendar days for materials and shop drawings, 7 for method statements (design 02). It reminds and escalates; it never accepts by itself. A returned record in "Waiting for us" of the contractor. An audit entry for each opening of a submittal file, as for drawings. Company names in Arabic. A CI job for the browser story. A route that lists locations, for the picker. Real files behind the demo submittals. |
| #348 `claude/p4-party-hand-over` | Hand-over of records (`docs/design/party-hand-over.md`) | FIX of the second review, small, given out at 08:36, points 1 to 3 pushed at `a6ed49b8`, migration `P-HANDOVER`, session `session_01MHFn2sZYNvT2PJpsApao5b` | A submittal whose only open step is the leaving company's own check goes back to draft with the removal. Until it is on main, a company that alone holds records can be suspended but not removed (`GR015`). Later: a route that suspends a company at once, the password again before a removal, a readable list of what was handed over. |
| #385 `claude/p4-install-people`, #390 `-projects`, then `-structure`, `-demo-seed` | P-INSTALL: companies and people, projects and roles, seed runner of a demo (#379 is on main) | **MERGE** of #385 at `422d685e` and #390 at `8f20c561`, numbers from 0085, after the showing | Follow-up slice: one person with two logins on one project may approve what they handed in; nothing compares persons yet. |
| Invitations, next | a fresh worker | to do | Step 3 (demo logins, and the mark that an installation is a demo), replacing a lost administrator with a notice to the others, a sign-in test against a real Keycloak with a remembered session, a clear message when the invitation page is reloaded. |
| Tenders, next | a fresh worker | to do | S-2 to S-4, plan in the text of #271. |
| #396, #401, #413 | Planned progress, parts 3 to 5 of M04-3a, rulings in §28 | **MERGE** of all three in the second look, at `151abeb8`, `a2a9de89`, `06d7f628`, on green CI, in this order | Baselines locked before 0057 hold no calendar, which the S-curve must allow for. |
| #398, #402, #412 | M11-2a, documents of companies, of people, and their routes | **MERGE** of all three at `2d4abfb3`, `480e6f9f`, `796a2a4c` after the security review; wait for green CI and numbers from 0081, session `session_01MHFn2pbJDom5y5KujYqyVz` | Follow-ups given out on `claude/p4-staff-documents-followups`: a record for a worker who is already on the roster, one current document of a type, erasing the mask, and a rule for the documents when a main contractor is replaced. Close #332. |
| Site checklists, next | a fresh worker | to do | Whatever sets up an installation calls the seeder, after the host organisation has its mark. A safety professional and a native Arabic reader confirm the content before a real site uses it. |
| #426 `claude/p4-install-structure` (P-STRUCT) | Work packages and locations of a real project from a file | **MERGE** at `4e5616ea`, after #385 and #390 | A command, written through a checked function of the database. A screen comes later; dates, weights and quantities belong to the baseline import. |
| #395, #404 | The seed test of the contracts, then the screens of the contract register | #395: **MERGE** at `60aa2e44`. #404: fixes of its review pushed at `3a92e0c5` (a decimal comma is refused), **MERGE** at `3a92e0c5` in the second look; after the showing | |
| #403, #405, #411 | Meetings: the screens, the nightly job of a series, the plan of the minutes | **MERGE** of #403 (`32d8d4e0`), then #405 (`e9c4db66`), on green CI | #405 meets #348 in two files: whoever merges second passes on the running company. The leader answers the questions of #411 before the build. |
| #359, #360, #362 to #367 | Dependabot updates | **MERGE**, in the next bundle of the leader | All unit tests, type checks and builds pass with them. The Keycloak image is pinned in several places that must stay in step (`scripts/check_image_pins.py`). |
| Regulation reference (L-071) | Rule data for the authority approvals, dates and limits, first AI checks | #378, #380 and #381: **MERGE**, in the next bundle of the leader | The reference is in `docs/product/source/regulations/` (L-072). 195 entries. Later: pin renewals, conditions and questions in the snapshot of the packs too. |
| Example drawings (on main, #407), then `claude/p4-demo-drawings-mep` | Twelve A1 sheets of CAD quality, with DXF (L-077); about thirty more of the building services | the second is being built, session `session_01MHFn2tte7imLPxQEuHDC5q` | `ARC-SD-501` revision A holds a mistake on purpose, for the consultant to find; revision B corrects it. No engineer has checked the sheets. The example files are loaded from a checkout of the repository; the API image must not hold them. |
| `claude/p4-submittal-readers` | The developer and the consultants can read every submittal once it has reached the consultant (L-083). Until now only a company with a step could: a developer's register was empty | being built, an agent in the session of the leader | It replaces "no grant widening" of design 02. Needed for the showing. Drafts and the contractor's own check stay inside the contractor. |
| #415 `claude/p4-markup-canvas`, then `claude/p4-markup-flatten`; #449 `claude/p4-drawing-notes` | The drawing tools on the review page, the marked copy, and notes on a drawing outside a review | #415: **MERGE** at `006d9df9`, walked on the real server, in #467. #449 waits until after the showing | |
| #422, #440 `claude/p4-dxf-to-pdf`, #473 `claude/p4-drawing-upload` | Controlled print, DXF to PDF, adding and publishing drawings on the screen (L-077) | #422: **MERGE** at `9a7020e8`. #440: **MERGE** at `56879f74`. #473: **MERGE** at `95c6b73c` | DXF with `ezdxf`, no conversion of Revit files. The paid way for DWG only with a yes of the owner. |
| #416 `claude/p4-regulation-knowledge` | The regulation reference as a knowledge base for the assistant and the hints (L-078) | FIX, given out at 10:20, an agent in the session of the leader | 1,807 entries. The checker accepted text of a model in the shape of a link or a mark, three rules of Abu Dhabi stood as federal, and some entries lost text. Rulings to write as §33: the routes stay behind a switch that is off until a lawyer has looked at ADR-0008 H1. Next: M19-1a, M20-1a. |
| #454 `claude/p4-demo-host-final` with #455 and #468 | The hosted demo on Render alone: host, data, and the start page where one click enters as a person (L-079, L-080). They carry #399, #420 and #442 | the project name is corrected (`c9b4716d`); being joined with #467, then the whole gate, session `session_01MHFn2pu1LNWK8dqWKYK6yw`; verdict by `session_01MHFn2rKfgRd9vUYmJ3ZzdV` | The real name of the Render project is `mubinflow-project-management`. |
| `claude/p4-daylight` | The new look of the whole app, option B of the owner (L-085), brief `docs/design/daylight-gallery.md` | **approved by the owner at 13:05** (L-088); ready head `21bf4031`; the independent review found five points (print in dark, a wrong line on the home of a contractor), given out at 13:34. It goes across every area. An agent in the session of the leader | The way back stays one range of commits. |
| #457 `claude/p4-showcase-all` (#424 to #448, #466, #472) | The areas of the showcase in one branch, with tests that every link and every figure agrees | `1b8b0e73` is in #467; the suite is being run on the clock of the coming days, because a test that depends on the date turns the checks red overnight. The last open items are in `docs/product/demo-acceptance.md` | |
| #474 `claude/p4-demo-home` | Home stays in the project; My Work has an address of its own | fixed at `998f8814`, in #467; second look by an agent of the leader | |
| #464 `claude/p4-send-to-subcontractor`, #481 `-web` | The main contractor mails an answer to a subcontractor (L-083) | **MERGE** at `2dbcb0f7` (first) and `5038b1d5` | Not part of the showing. |
| #487 `claude/p4-title-block-reader` | Number, title, revision, scale and date out of an uploaded drawing | REVIEW at `5798d0ba`; joined to the upload after #473 | 45 of 45 on our own sheets, which share one title block. The drawings of the owner are the real measure. |
| #485 `claude/p4-offline-drafts` | A site blocker with photos written without a signal (U-57) | **MERGE** at `d46ebd34`; now `18e2d28e`, on #482 with one raise form: third look by `session_01MHFn2tte7imLPxQEuHDC5q` | Its writer, `session_01MHFn2rKfgRd9vUYmJ3ZzdV`, goes on with `claude/p4-lazy-parts`. |
| #471 `claude/p4-submittals-after-answer`, then `claude/p4-rfi-screens` | Requests for information: API (M02-9a), then the screens | #471: **MERGE** at `33284986`. Screens being built, session `session_01MHFn2qJuksBajxorkUkvid` | Readers see the time and cost flags; every role that raises or closes may reopen, in its own company. |
| #482 `claude/p4-blocker-screens` | Screens of the site blockers (M05-4b), then site settings and weather | #482: **MERGE** at `f47b0806`. #489 `claude/p4-site-screens` (site settings, weather): **MERGE** at `30937d21`, points closed at `af016b2c`. One small commit follows: editing closes at the first act of the holding company | |
| #477 `claude/p4-payment-claims` | The payment claim tracker, API (L62-PAY-a) | **MERGE** at `d4893b64`. To add: a test that a company which joins later sees no draft | No amount, and nothing it can be worked out from, for the client side and the consultants. |
| #480 `claude/p4-drawing-pins` | Pins on drawings, API (U-05, gap G4) | corrected at `ab0d40cf`, second look by `session_01MHFn2tte7imLPxQEuHDC5q` | A person who may not read a record learns nothing of its pin. |
| #479 `claude/p4-comment-closeout` | Every comment of a returned submittal gets an answer before the new revision (U-46) | **MERGE** at `ec534c67`, draft migration `P-CLOSEOUT`. To add: a test that an answer the reviewer did receive still counts | |
| #486 `claude/p4-pdf-confine` | The PDF helpers in confinement | **MERGE** at `a293ae5e` | Not in the showing. It needs Landlock in the kernel: prove it on Render before it goes there, or stamps stop. |
| #490 `claude/p4-install-screens`, #497 `claude/p4-location-list`, then `claude/p4-discipline-key` | Set-up screens: companies, projects, people; the list of locations; one rule for the spelling of disciplines | #490: server **MERGE** at `d223fae8`, screens FIX at `a85afc7b`, given out at 18:15. #497: **MERGE** at `1eed1b00`, after #426 | Decided: the spelling of a discipline never decides access; the policy and every SQL filter compare a key in upper case, stored values stay. Then `claude/p4-import-screens`. Session `session_01MHFn2qNgUf643k1c9FGPfc`. |
| #491 `claude/p4-title-block`, #498 `claude/p4-sheet-number`, then `claude/p4-dxf-upload` | Title block read as a suggestion (G6); number and revision of the sheet beside ours | #491: **MERGE** at `b2551b63` (the last change read by the leader). #498: **MERGE** at `841b9e14`, after #491, draft `P-SHEETNO`. DXF upload: #502, being built | Session `session_01MHFn2qMdDoBkY2wWhjDio1`. |
| #493 `claude/p4-inspections`, #495 `claude/p4-inspection-screens`, then `claude/p4-inspection-files` | M07-2a, inspection requests: API, screens, files | #493: **MERGE** at `64329c3d`, small points closed at `6b72935e`. #495: FIX at `2c61cb31` (an engineer limited to a discipline is refused; an emptied note stays), given out at 17:57, session `session_01MHFn2qqs6Eykhpq9iknZXM`. Files: #501, being built, session `session_01MHFn2rfy4vZYvZdqgkLkYx` | Every main consultant reads a request that was sent, only the inspecting one decides. A rejected inspection stays one request with its attempts. |
| `claude/p4-phone-fixes` | Phone faults of the walk at 390 px (top of #483) | given out at 17:08 to `session_01MHFn2pugWajUv7Gs4RRiRc` | Not for the showing: on a phone the presenter avoids the bell, the daily reports in English and long registers. |
| #492 `claude/p4-organisation-chart` | The organisation chart, API and screen (M11-6a) | one small item left of the second look at `cd13e474` (roles for a design subconsultant), given out at 18:05, then a short look because permissions change, session `session_01MHFn2qqs6Eykhpq9iknZXM` | Each company with a login fills its own seats, the main contractor also those of companies without one; no seat for a foreman who does not sign in; contacts only as wide as their holder chose. Commissioning agents, hotel operators, labs and inspection agencies see the chart and fill their own seats; brokers and banks do not. |
| #503 `claude/p4-staff-document-screens` | Screens of the documents of companies and people | DRAFT at `428b6230`, session `session_01MHFn2pbJDom5y5KujYqyVz` | On #412 and #423. |
| #494 `claude/p4-daily-report` | The daily report, API and screens | DRAFT at `7111ca14`, session `session_01MHFn2rQbbGLLrUnV9f5dpr` | Its review goes to `session_01MHFn2ppd9iUC7tq8Rpd3qs` when it is ready. |
| #496 `claude/p4-demo-start-commands`, #499 `claude/p4-phone-fixes` | Start commands and going on from a step; the app on a phone | #496 ready at `e2764bcc`, goes into update 1. #499: DRAFT, session `session_01MHFn2pugWajUv7Gs4RRiRc` | To add to #499: a clear screen when the session store does not answer, and the blank box on the printed page. |
| #411 `claude/p4-meeting-minutes`, #500 `claude/p4-meeting-actions`, then `claude/p4-meeting-minutes-screens` | Minutes and actions of a meeting (M06-3a, M06-4a), then the screens with My Work and the bell (L-083) | #411: FIX at `1367773c`, given out at 18:06; #500: **MERGE** at `78eba89c` with it. Session `session_01MHFn2tEuV8x2kN3Z46h9Jw` | Decided: issuing always succeeds; a suspended or removed company gets no copy and the minutes say so; an action cannot be given to one. An action of a company without a login is carried by the main contractor. A person may report and accept only when the company asked itself. |
| `claude/p4-meeting-minutes` (#411) | Minutes and the tasks out of a meeting (L-083), rulings in §32 | being built, session `session_01MHFn2tEuV8x2kN3Z46h9Jw`: first part pushed, then the actions | Screens after that. |
| `claude/p4-daily-report` | M06-6a, daily report | given out at 16:15 to `session_01MHFn2rQbbGLLrUnV9f5dpr`, after #489 | API first. |
| #476 `claude/p4-demo-acceptance` | The walk with the clock of the coming days | joined. The completion date is fixed at 9 October 2027 on every day (`75874e6b`), seen by the leader with the clock of 24 December | The tester, session `session_01MHFn2pugWajUv7Gs4RRiRc`, walks the real server now. |
| `claude/p4-pdf-confine` | One confining start for every helper program that reads an uploaded file | being built since 14:52, session `session_01MHFn2qMdDoBkY2wWhjDio1` | After the showing, with a security review. |
| #478 | DWG to PDF, measured: 123 of 142 samples complete, 10 with objects missing without a word, 9 refused | stays a draft | Not built in before about 20 real drawings of the owner were tried; they are never committed. |
| After the showing | Easy pieces first, as promised to the owner at 13:52; then, from the comparison with other products: pins on drawings (U-05), the offline phone app, readers for specifications and title blocks | to plan | The full list with a decision on each gap is `docs/product/competitor-gaps.md`; new are U-113 to U-117. Procore, Autodesk and Aconex are still to be compared. |
| Merged this round | leader | #165, #197, #186, #162, #199, #185, #192, #195, #191, #202, #193, #194, #204, #203, #207, #200, #213, #154, #215, #198, #216, #217, #209, #212, #161, #205, #220, #222, #211, #219, #196, #229, #230, #223, #158, #231, #201, #232, #221, #234, #225, #236, #241, #238, #237, #242, #206, #239, #224, #247, #249, #251, #252, #233, #218, #255, #248, #214, #227, #260, #240, #257, #259, #265, #258, #256, #267, #269, #273, #226, #244, #270, #276, #274, #250, #278, #279, #261, #243, #235, #283, #287, #246, #272, #288, #254, #289, #290, #263, #284, #253, #271, #292, #291, #268, #286, #266, #281, #228, #298, #277, #262, #294, #300, #285, #302, #282, #293, #305, #307, #309 (replaces #295), #311, #312 (replaces #296, #301, #304, #275, #264), #314, #316, #318, #306, #280, #320 (replaces #310, #313, #303, #308), #321, #323, #327 (replaces #299 and #319), #324, #329, #336, #331, #335, #337 (replaces #326, #297, #322, #317, #334, #333, #330), #339 (replaces #315), #342 (replaces #338), #340, #343, #341 (through the leader's branch), #344, #353 (replaces #346 and #352), #361 (carries #347), #349, #351, #374, #377 (replaces #325, #328, #345, #350, #354 to #358, #368, #370 to #373, #376, #382, #384), #393, #400 (replaces #379, #369, #391, #392, #383, #388, #407) | Done. #122, #123, #208 and #210 are closed. |

## How to resume

1. Read `CLAUDE.md` (it loads automatically with this file), then `docs/LEDGER.md` in full and `docs/CHAT_HISTORY.md`, then `docs/design/RULINGS.md` and `docs/AGENT_PLAYBOOK.md` §9.
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open&per_page=100" --jq '.[] | "#\(.number) \(.head.ref) \(.head.sha[0:7]) \(.title)"'`, then run `scripts/leader/ci_status.sh` on them.
4. Reconcile each PR with the Active work table:
   - for a FIX row, compare the branch's newest commits with its fix items;
   - for a REVIEW row, run a reviewer;
   - for a stalled row (no commit for 30 minutes after its fix items), dispatch your own worker on that branch with the listed items.
5. Start your own workers for Recommendation 2 and 3, up to the session cap, and fill the rest with in-process agents.
6. Update this page and `docs/CHAT_HISTORY.md` every 30 minutes (L-067), whenever active work changes, and before any long pause. Before pushing, run `make check`.
