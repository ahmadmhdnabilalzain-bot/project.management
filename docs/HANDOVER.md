# Handover

**Last updated:** 2027-01-01, 17:15 UTC. The pause of L-098 is over (L-100): `session_01VEtrwmD8H1mTM4H1yxdRJH` leads again with 29 running workers; seven more wait for a place. Merged today: #520 (corrected tests, CI, documents; no feature). Nothing is proven yet in the sense of L-107. The demo on Render is deleted (L-102).

Everything you need is in the repository: this page, [the full list of pending builds](product/pending-builds.md), `docs/LEDGER.md` (L-001 to L-107), `docs/CHAT_HISTORY.md` (what the owner and the leader said, with every promise), `docs/design/RULINGS.md` (§1 to §34), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9. What each merged pull request brought is in `docs/archive/handover-2026-12-23.md`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation). While work runs it is
brought up to date every 30 minutes (L-067).

## Situation

### The product

- **What it is.** "MubinFlow - Projects" (L-082): a UAE construction project-management platform, meant to be the only tool a site needs. Each client gets its own copy and its own installation (L-059).
- **Who buys it.** A developer or a consultant, never a contractor (L-084). The buyer hosts; every other party is a guest organisation inside the host's tenant (L-043, L-045). Construction only: no property sales, no escrow (L-055). Scope ends at handover (L-042, L-049).
- **Where to start.** Read `docs/product/VISION.md`, then the whole ledger.

### What works today

| State | Areas |
| --- | --- |
| Real, with screens | Sign-in, project page, Home, My Work and the bell; drawings with controlled print; submittals with marks, comments, deadlines, signature, stamped file and review sheet; sending an answer to a subcontractor; requests for information; site blockers; site settings and weather; meetings; contracts; organisation chart |
| Real, without screens yet | Attendance devices, events and manual entries; the roster; company and staff documents; planned progress; payment claims; inspection requests; who answers for what; project stages and the opening of a tender; form templates; authority rule data; pins on drawings; DXF to PDF |
| Example pages only, in the demo build | Quality, safety, permits, authority approvals, materials and deliveries, budget and cost, claims, variations, tender, decisions, handover, chat, specified against submitted |
| Not there at all | Payroll, company accounts, the phone app, the 3D model viewer, the AI assistant and hints |

### The demo is off until the product is finished

- **The owner spends nothing on Render until the project is fully done (L-102, L-103).** Deploy nothing there and switch nothing on.
- **The demo is deleted.** The owner deleted the project `mubinflow-project-management` on 1 January 2027; the leader checked that no `pm-demo-*` service, database or project is left. The pause planned for 24 December had not happened, so it had run since 23 December. Touch nothing else in that Render account.
- The version that ran was `853e0159`; the whole story had passed on the real address (#483). All its data is invented, so nothing is lost with it. `render_up.py` builds a demo again from nothing.
- **Update 1 is written, not built in the sense of L-107, and was never deployed:** branch `claude/p4-demo-host-final`, `db538b88` (the one-piece logo, the photo-like building, two corrections on Home and Progress). Its full checks have not run on that head.
- **For the presenter:** `docs/runbooks/demo-presenter.md`. A laptop of 1440 px is best. Print the saved stamped drawing, not the page.
- The assistant is off. Nobody types a password (L-080). All data is invented.

### The owner never wants to repeat an answer (L-056)

- Read `docs/LEDGER.md` end to end and `docs/CHAT_HISTORY.md` before asking the owner anything. Ask only business questions the ledger does not answer, in plain words, with options and a recommendation.
- No business question about the product is open. The answers that decide most:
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
- Agents run in parallel, with the model matched to task complexity: as many as the platform starts (L-105).
- The owner does not want to click approvals. Avoid commands and tools that ask for one, and tell the workers.
- Designs must never look machine-made, and quality is well above "it works".
- A worker counts as running only after its log shows a real start. The owner was once told a wrong number.
- The leader decides every technical question and merges green, reviewed PRs without asking (L-001, L-005, L-007).
- Nothing is called built before it is tested, proven in the running app, and merged green on `main` (L-107, playbook §11). Never assume; write "not proven".
- Plain language when talking to the owner.

### Phases (`docs/ROADMAP.md`)

- Phase 0 is done. Phase 1 (scope of R1) is signed off (L-052).
- Phases 2 and 3 (architecture, platform core) are mostly on main.
- Phases 4 and 5 (the modules of R1) are under way: see the pending builds.

### CI

- Eight required checks on `main`: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build`. The ruleset already requires all eight.
- The tests run in four parallel parts (`test-parts` in `ci.yml`, since #312). `test` is the required check and fails unless every part succeeded. When a part comes near its 20 minutes, add a shard; do not raise the limit.
- Docs-only PRs skip CodeQL and web e2e.
- Run `make check` locally.

## Background

### Rules of work

- These live in `CLAUDE.md`, `docs/AGENT_PLAYBOOK.md` and the ledger.
- Phases are planned in `docs/ROADMAP.md`.
- Workers are Haiku or Sonnet, briefed with the playbook template and checked every 10 minutes (L-106).
- Every PR gets one independent Sonnet reviewer (playbook §9) and merges on `VERDICT: MERGE` plus green CI.
- Each new owner instruction is appended verbatim to the ledger in the same PR as its work.
- Each new technical ruling goes into `docs/design/RULINGS.md`, which is binding and is never reopened.

### Architecture

- **Stack.** A TypeScript modular monolith (ADR-0004): NestJS on Fastify, PostgreSQL with FORCE RLS and Drizzle, BullMQ on Valkey, Keycloak, and object storage behind the S3 API, with React and Vite for the web and Expo for mobile.
- **Tenancy.** Tenancy and party scope follow ADR-0005 and its amendments. The table classes TEN, WSH, GRT, PRV, CON and TND are in RULINGS §2, and definer functions follow R10 (RULINGS §3).
- **Hosting.**
  - Production is one installation per client, in the UAE (L-059, RULINGS §13).
  - The demo runs on Render alone, with synthetic data (L-079).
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
- Cloud sessions are capped: 29 started on 1 January 2027, earlier it was 8 to 10. A refused start stays pending, and an idle session that was refused does not try again by itself: a new `send_message` starts a new attempt. Check with `list_events` that it really started. In-process Agent workers with `isolation: worktree` fill the rest.
- A worker that uses `send_message` or `send_later` can stop at a permission prompt nobody answers. Workers report in a "Status for the leader" section at the top of their PR text instead, and the leader watches the PRs.
- A cloud worker reads a message only when its turn ends. One that runs `sleep` while it waits for CI reads nothing: tell every worker never to sleep, and send an urgent list with `priority: now`, which interrupts it.
- Messages to remote sessions can be lost. Confirm a brief arrived with `list_events` (kinds user and result), and resend it marked as a resend.
- A CI rerun reuses the old merge ref. After main moves, the PR must merge main and push.
- The tests of `platform/documents/overlay` and of the demo sheets run in a cloud container after two steps: `apt-get install -y qpdf`, and Node 26 instead of the Node 22 of the machine: `npm install node-linux-x64@26.15.1` in a scratch folder, then put its `node_modules/node-linux-x64/bin` first in `PATH`. Then all 298 pass (23 December).
- The governance check keeps ADR numbers contiguous.
- **Docker works in cloud containers once it is started by hand:** `dockerd > /tmp/dockerd.log 2>&1 &`, wait 8 seconds. Build the packages first (`pnpm -r --filter './packages/*' run build`), then `npx vitest run test/<file>` in `apps/api` runs the Testcontainers tests. `turbo` cannot spawn, so run package checks one at a time.
- Plugins ask for a set-up questionnaire when a session starts (Agent Archive, Socratic). Tell every worker to ignore it, or it waits for an answer.
- Work that is not pushed is lost with its machine. Every worker pushes at least every 30 minutes.
- Migrations are numbered in merge order, and the journal `when` must strictly increase (RULINGS §7). Where main ends is in "Active work". A PR keeps its migration in `apps/api/drizzle/drafts/` and gets its number at the merge with `scripts/renumber_migrations`.

### Sessions from before

Every session named in this repository is closed or out of reach. Their work is what is on GitHub, nothing else. The last thirteen each wrote "Handover (closing)" at the top of their pull request: what is done, what is not tested, the steps left and the traps.

## Assessment

### Risks

- **Scope.** Release 1 has 174 slices; the counts are in `docs/product/pending-builds.md`. The demo looks much further than the product: about half of its areas are example pages without a database. Whoever sells must know which half.
- **The two brochures.** They show everything as working (L-094, L-096). Each module they name has to be built before it is sold.
- **The first load of the web app** has a limit of 200 KB that is never raised. Measure the demo build too (`VITE_DEPLOYMENT_PROFILE=demo`): it is about 1.3 KB larger, and only CI built it. Arabic strings load apart since #508 (`i18n/language-loader.ts`).
- **Review is the bottleneck.** Workers finish faster than reviews clear. Run reviews in parallel, one Sonnet agent per PR.
- **Company isolation.** Clients are separated by having their own installations (L-059). The companies inside one installation are separated only by RLS, party scope and the fitness tests. Treat any RLS or definer finding as blocking.
- **Many client copies (L-059).** Each fix must reach every client copy. Copies that drift from the master make upgrades slow and risky. RULINGS §13 sets the rules, and the release and upgrade procedure must exist before the first client copy is made.
- **Government clients (L-030).** GOV-01 to GOV-25 in `docs/security/government-compliance.md` are unverified until that research is in (Recommendation 4). Government tenants keep AI features off until GOV-12 and GOV-21 are verified (RULINGS §8).
- **Rule packs.** The payroll, WPS, VAT and corporate-tax rule packs need professional review before go-live (ADR-0006).
- **Counsel questions.** PDPL erasure against the 10-year audit log, and the staff-document count threshold.
- **Government progress report (L-025).** It has no owner template.

### Open owner actions

1. Nothing about Render: the demo is deleted, and a new one waits for the finished product (L-102).
2. After the meeting: about 20 real AutoCAD drawings, to try the free converter on. They never go into the repository.
3. Not urgent, for a session with admin rights: part C of `docs/research/local-session-brief.md` (old branches, scan settings).
4. Before the first client installation: the leader tells the owner from which server size on the virus scanner costs nothing extra (L-064), and proposes the host in the UAE.

## Recommendation

1. **Keep the lanes running** that "Active work" lists; nothing is deployed (L-103).
2. **Finish the open pull requests** in the order of the table below. Most are built and need one correction, a review or a clean run of the checks.
3. **Then the short pieces that make built things visible:** the screens of claims, pins, transmittals, attendance and expiry dates.
4. **Then the areas that the demo only shows**, in the order the buyer asks about them: inspections and NCRs (M07), authority approvals (M12), variations (M13), material samples (M16), dashboards (M09), specified against submitted (M23), tender (M14), handover (M15), client decisions (M17), safety (M08), chat (M21).
5. **Before the first client signs:** the tooling for releases and client copies (L59-RELEASE), the security review, the restore drill and the choice of the host in the UAE.
6. **The official research** (#381) is folded into the compliance, hosting and attendance documents. A Dubai government client needs a host certified by DESC; Abu Dhabi and the federal side are not settled; AI stays off for government clients unless they agree in writing.

### The plan to continue all pending builds (L-099)

Six steps finish release 1. The lanes of each step, the order of the slices in them, what is missing of each slice, the later releases and the small things left over are in [docs/product/pending-builds.md](product/pending-builds.md). Start there, with step 1.

| Step | Lanes, with their slices in order | Done when |
| --- | --- | --- |
| 1. Close what is open | Small rules first; Meetings (M06-3a, M06-4a, M06-5b); Site (M06-6a, M05-2a, M05-4b); Inspections (M07-2a); Set-up of an installation (P-INSTALL); Documents of people (M11-7b); Drawings; Rules | No pull request is older than the newest merge. |
| 2. Finish the base and show what is already built | Platform (P-ENG2, P-NTF3, P-DOC2, P-MEDIA, P-SEARCH); Portals (L61-PORTAL, L61-RECORD); Documents (M02-6a, M02-10a, M02-7a, M02-8a, M02-13b, M02-14, M02-15); Stamps (M03-4a, M03-5a, M03-6b); Claims (L62-PAY-b); Programme (M04-4a, M04-5a, M04-6b); People and attendance (M11-2a, M11-3a, M11-5a, M11-8a, M11-9, M10-3a, M10-6b); Dashboards (M09-3a, M09-4a, M09-5b) | Each of these areas replaces its example page in the demo, or adds a page, and a browser test walks it as three parties. |
| 3. Quality, authorities, specified against submitted | Forms (M18-3a, M18-4b, M18-5a); Quality (M07-3a, M07-4a, M07-5a, M07-7a, M07-6b, L61-SITE); Site (M06-7a, M06-8b, L61-DELIV); Authorities (M12-2a, M12-3a, L61-VISIT, L61-FINE, M12-5b); Specified against submitted (L-083) (M23-1a, M23-1b, M23-2a, M23-2b, M23-3a, M23-4a, M23-5a, M23-6a, M23-7a, M23-7b, M23-8, M23-9) | A submittal shows by itself where it differs from the specification. An inspection goes from request to result with photos. The deviation of an unlisted maker follows with step 4. |
| 4. Money, tender, samples, decisions, handover | Variations (M13-1a, M13-2a, M13-3a, M13-4a, M13-5a, M13-6b); Tender (M14-1a, M14-2a, M14-3a, M14-4a, M14-5b); Material samples (M16-1a, M16-2a, M16-3a, M16-4a, M16-5b, M16-6); Client decisions (M17-1a, M17-2a, M17-3a, M17-4a, M17-5b); Handover (M15-1a, M15-2a, M15-3a, M15-4b) | A project can be walked from tender to handover without an example page. |
| 5. Safety, chat, assistant | Safety (M08-1a, M08-2a, M08-3a, M08-4a, M08-5a); Chat (M21-1a, M21-2a, M21-3a, M21-4b); Assistant (M19-1a, M19-2a, M19-3a, M19-4b, M19-5a); Hints (M20-1a, M20-2a, M20-3a, M20-4a); Attendance and widgets (M10-4a, M10-5a, L61-WIDGET) | No example page is left in the demo. AI answers only what it can prove from the reference, and stays off for government clients. |
| 6. Ready for the first client | Later parts of R1 (M03-7a, M04-7a, M04-8, M09-6a, M10-7a, M12-4a, M13-7a, M15-5a, M18-6b); Release and client copies (L59-RELEASE); Hardening (M01-5, P-GOV) | The exit criteria of phase 6 in `docs/ROADMAP.md`. |

**Found by the audit:** nine things the owner asked for had no slice; they are in the pending builds now (M02-14, M02-15, P-MEDIA, P-SEARCH, M11-9, M23-8, M23-9, M04-8, P-GOV).

**Later releases,** cut into slices in [docs/product/later-releases-plan.md](product/later-releases-plan.md): R2 brings Primavera import, bill of quantities, claims with amounts and the phone app; R3 payroll, purchasing, stock, plant and the 3D viewer; R4 company accounts, tax and testing and commissioning; R5 the assistant that reads drawings; then integrations.

## Active work

`main` is at `d43ff817` (#520, merged at 17:17 with every check green: the dates that expired, and the queue of the browser checks). Thirty-six Sonnet workers were opened as cloud sessions, children of the leader's session, each with the standing brief of `docs/AGENT_PLAYBOOK.md` §10. They report only at the top of their pull requests. Check each by its own ID every ten minutes (L-106).

| Worker | Session | Lane, in order |
| --- | --- | --- |
| W1 | `session_01VEtrwmgcWA5gdxPn5tgnHH` | Set-up screens #490, import #505 |
| W2 | `session_01VEtrwjeaRa6qkKar69Hswv` | One rule for the spelling of a discipline, #495, #501, rest of M07-2a |
| W3 | `session_01VEtrwjEngZMcZzC47PXbaR` | Meetings #411, #500, #506 |
| W4 | `session_01VEtrwoSJ6tr7i7XDWYdzKJ` | Daily report #494, its second half, M06-7a |
| W5 | `session_01VEtrwn3k1EVYueWTebdih4` | #503, rest of M11-2a, M11-3a, M11-5a, M11-8a |
| W6 | `session_01VEtrwnHEMgsFZXFrsx9p9s` | #502, #449, pins on the drawing page |
| W7 | `session_01VEtrwnhwQnn7KURjHu2VQv` | P-DOC2, M02-8a, M02-13b |
| W8 | `session_01VEtrwnUdi9HoWLzgPDUcUK` | P-ENG2, P-NTF3 |
| W9 | `session_01VEtrwjbMSznKEk7EzsjD8R` | M09-3a, M09-4a, M09-5b |
| W10 | `session_01VEtrwm9tZxarAqz2HPeeBg` | M18-3a, M18-4b, M18-5a |
| W11 | `session_01VEtrwmmde3Zd5wzv8kV2bJ` | M04-4a, M04-5a, the page of M05-4b, M04-6b |

W12 to W20, by title in the list of sessions: variations (M13); documents and specification (M02-6a, M02-10a, M02-7a, M23-1a, M23-1b, M23-2a); authorities (M12-2a, M12-3a, L61-VISIT, L61-FINE, M12-5b); client decisions (M17); handover (M15); safety (M08); chat (M21); #416 then the assistant (M19); portals, claim screens, #348 and L61-RECORD.

W21 to W29: tender (M14); quality (M07); attendance (M10); search and the check of staff documents (P-SEARCH, M11-9); correspondence, QR, video and voice notes (M02-14, M02-15, P-MEDIA); missing parts of M03-4a, M23-4a and M05-2a, then stamps (M03-5a, M03-6b); library updates and L59-RELEASE; the programme of release 2; the bill of quantities.

**Created, start refused by the platform.** Their brief is kept; when a place is free, send one message to the next and confirm that it runs:

| Worker | Session | Lane |
| --- | --- | --- |
| W30 | `session_01VEtrwnmM3Xz3wqrxzMdFNP` | Contracts, certificates, bonds, risks (R2) |
| W31 | `session_01VEtrwo9nANbjGcrzrqR67v` | Phone app (R2) |
| W32 | `session_01VEtrwnxsqTMJmmXsjPibyJ` | Payroll (R3) |
| W33 | `session_01VEtrwjoWvmrnYetz8JTSyN` | L61-DELIV, M23-8, purchasing and stock (R3) |
| W34 | `session_01VEtrwkq2FMbhgwezvNhxsq` | Plant and cranes |
| W35 | `session_01VEtrwkqgSQRJrHpkhpn25K` | 3D viewer (R3) |
| W36 | `session_01VEtrwnmfPpQSLFQXsvrLmw` | Company accounts (R4) |

**W37, the tester of `main`** (`session_01VEtrwnvmpzwxHcTxhppMC9`, L-107): walks the whole product from an empty database as every party, keeps `docs/testing/proof-of-main.md` and corrects what it finds. It took the place of W29, whose session is archived: the bill of quantities stands on `claude/p5-boq-design` (#521, review says FIX) and `claude/p5-boq-structure`, and goes on when a place is free.

**Found on 1 January:** Web e2e was red on `main` because a browser test typed the date 30 December 2026. Two API tests (`blocker-choices`, `blocker-files`) typed the same date. All are corrected on `main` since #520; W37 looks for more dates that expire. GitHub runs only about five of our jobs at once: W27 makes the browser checks run on pull requests that are ready, and splits them.

**After those:** material samples (M16, after M02-6a), M04-8, P-GOV, M23-5a and after, the hints (M20), release 5.

**Decided:** the consultant who reviews a document may also download its CAD file; a client and other contractors may not (#502).

The twenty sub sessions of 21 to 23 December are archived (L-101). Eighteen of them carry a mark that some local commits were never pushed. The ones looked at belong to slices that are on `main` or in an open pull request; not every branch was compared.

### State of the reviews on 1 January 2027, 17:15 UTC

The exact points of each FIX were sent to the worker's session. "FIX sent" means the worker is on them; look at the top of the pull request for the newest head.

| PR | What | Result |
| --- | --- | --- |
| #411 | Minutes of a meeting, server | **MERGE** (`d9e3934a`). Numbered **0102**, walked as every party, whole API suite passed except the converter that its machine lacks. Left: merge main, all checks of GitHub on that head (W3) |
| #526, then #495 | Spelling of a discipline; inspection screens | **MERGE** (`28f92c5c`, `1f2c1dba`; #495 moved to `e2cc3ae2` for two small corrections that the leader reads). Left: the walk, main, checks (W2) |
| #533 | Kinds of tender owner | **MERGE** (`0175ea6b`; `690b3334` changes one message). Left: the walk with the roles of #490, main, checks (W21) |
| #539 | Library updates | **MERGE** (`a0336f33`; `a049e393` adds one check). Proven with old data on the new images. Left: main, checks (W27) |
| #490 | Set-up screens | **MERGE** (`53dea833`), walked in five steps from empty. One more push with small corrections that the leader reads, then main and checks (W1) |
| #554 | The page with the state of the system refused everybody | Found by W37, review runs |
| #527, #531 | Dashboards, server; templates | Answered (`970bb5ef`), second look runs. The worst case takes 2 and 4 seconds (W9) |
| #553 | Reading and writing Primavera and MS Project files | First review runs (W28) |
| #416 | Reference of construction rules | FIX sent: a false "another emirate" on every project, and a rule without a test (W19). Rulings: §34 |
| #449 | Notes on drawings, server | FIX again at `f84b12ff`: share and save must name the layer and its version; no test as client or consultant (W6) |
| #503 | Staff document screens | FIX again at `d86b5e84`: "nothing was saved" although a draft stays; a green licence that expired; an old form overwrites; the list on a phone (W5) |
| #521 | Design of the bill of quantities | FIX: parties that could read prices; its worker is archived, the points stand below |
| #522, #525, #550 | Design, calculation and routes of the programme | FIX sent to #522 and #525, answered at `965fc333`; a look at the new heads is due, #550 needs its first review (W28) |
| #524 | Export to PDF and XLSX, server | FIX sent: links live 60 seconds, limits on requests, a download ends when rights became narrower (W7) |
| #529, #536 | Progress curves; alerts | FIX sent: too slow for 2,000 activities; certified progress counts by the day of the decision (W11) |
| #532, #544 | Forms, server and screens | FIX sent: people limited to a discipline or a place cannot fill in a form; typing during a save is lost; photos wipe answers; errors unseen on a phone (W10) |
| #547 | Checklists of inspections from form templates | FIX sent: the host cannot have its own general list; rules of a list vanish without a word (W10), after #532 |
| #534 | Checking a signature, server | FIX sent, second look: the evidence bundle only for the signer's company; a damaged record answers "invalid" (W26) |
| #538 | Variations, server | FIX sent: the database let a submitted variation go back to draft (W12) |
| #540 | Releases and client copies | FIX answered, proof of install, upgrade and way back still runs (W27) |
| #541 | Base of the assistant | FIX sent: two guards without a test; no leak (W19) |
| #543 | Chat, who may reach whom | FIX sent: a suspended company still writes; an outsider learns who is in a direct message (W18) |
| #546 | Close-out package, server | FIX sent: a contractor chooses who accepts its evidence; limited consultants are locked out (W16) |
| #548 | Authority documents and gates | FIX sent: one person uploads and accepts; a file is accepted before its virus scan; rights of the host missing (W14) |
| #549 | Non-conformance reports | FIX sent: closes with open comments; an inspection of another trade closes it; spelling of a discipline; history can grow after closing (W22) |
| #555, #557, #558 | NestJS and Fastify together; kinds of submittal and the specification index; a wrong message on the blocker page | READY FOR REVIEW, a review is due (W27, W13, W37) |

**Written, not ready for a review yet:** #494 (daily report), #500, #501, #502, #505, #506, #523 (delegation), #528 (proof of `main`), #530 (pins on screen), #537 (expiry dates), #542 (transmittals), #545 (who is on site), #551 (permits to work), #552 (search), #556 (remove a draft, reveal a number).

**Decided by the leader on 1 January, binding for the slices named:**

- Variations: the developer's finance role reads a price, the representative and the consultants do not. After an early warning the client sees its estimate, never the working quotation (M13).
- Exports: the client's finance may export the claims list, which holds no amount. A suspended company neither asks for an export nor downloads one (P-DOC2).
- Programme: only the main contractor that owns a programme writes it; other contractors write their own weekly commitments (PG slices).
- Signatures: other companies check a signature online; the evidence file holds login data and stays with the signer's company (M03-4a).
- Chat: with the client side in a channel, a contractor's administrator adds and removes only their own people. Without a consultant left, the contractor reads and does not write. The last administrator names another before leaving (M21).
- Authorities: the host company uploads too; nobody accepts without the right to read (M12-2a).
- Tender: a consultant host may run the tender of a developer without a login. The party model does not allow such a developer yet: L61-RECORD (W20).
- Submittals get an optional location, so that a reviewer limited to places can decide (found by W37; W13 builds it).
- The stage of a project gets a screen; until it is moved a new project takes no submittals (found by W37; W1 builds it).
- Forms: consultants and the client side read submitted inspection and safety forms, never drafts; other checklists stay with the company (M18-3a).
- Close-out: a provider asks for a new due date and does not set it; only its own as-built revisions count as its evidence (M15-1a, M15-2a).
- Non-conformance: with two main contractors, who raises a report against a subcontractor chooses which of them answers. M07-7a is merged together with #549.
- Authorities: two different people upload and accept, also within one company. Who marks a comment as done never confirms it (M12-2a, M12-3a).
- Permits to work: a contractor never lifts the stop of a consultant or of the client side. Another contractor reads number, kind, place, time, state and holder only. Inductions are "declared by the holder" until M11-3a (M08-1a).
- Daily report by location: the discipline limit does not count, the limit by place does (M06-6a).
- Material inspections are built on #495, without waiting for it (M07-3a).
- Assistant: nothing goes to an outside model before personal data is taken out; it uses the reference of rules within RULINGS §34 (M19-2a, M19-5a).

**What W37 has shown on `main` so far** (#528, `docs/testing/proof-of-main.md`, on an installation set up as a client's): a submittal from creation to approval with signatures, a request for information, a blocker to its end, a series of meetings, an infected file refused, the money walls of contracts, and the screens as nine people in both languages. Every row still counts as **not proven** until its refusals and both languages are walked as well.

**Points open on #521** (head `964a36af`): only employer and contractor may read a rate (`con_money_side`, and exclude both price permissions for PMC and cost consultant); the finance role of the developer reads prices, not the representative; a subcontract bill gives the client and the consultants no grant, step or notice; the priced source file and its import are private; `currency` moves to the price tables and money is named `*_minor`; the amount and the input columns for each kind, lump sums included; the consultant's reading is checked in BOQ-2. The package on `claude/p5-boq-structure` has four open security points: do not ship it.

**GitHub's machines are the bottleneck.** Since #520 drafts skip the browser, story and CodeQL checks, once their branch holds the new `main`. Until then the leader cancels queued browser, story and CodeQL runs of drafts, and runs on heads that a review sent back. Before a merge all of them run in full on the head that is merged.

### Open pull requests

Where the table of reviews above says something newer, it counts. None of them is built in the sense of L-107. Read "Handover (closing)" at the top of each. "Draft" names the migration that still needs a number.

| Order | PR | What it is | State | What is left |
| --- | --- | --- | --- | --- |
| 1 | #490 `claude/p4-install-screens` | Set-up screens for companies, projects and roles | Server approved, screens FIX | Points 1 to 5 of its screen review, each with a test (all in its handover): the company dialog that stays stuck, "Send again" only for an administrator's invitation, company names in Arabic on project pages, no part offered that the company already holds, a question before typed text is thrown away |
| 2 | #495 `claude/p4-inspection-screens` | Screens of inspection requests | FIX, one item | In `raisableDisciplines`: a person without a limit is offered every discipline, also when a colleague is limited to one. Then a second look and the merge of main |
| 3 | #501 `claude/p4-inspection-files` | Photos and files on an inspection request | Written, no review | A review (its four decisions are in its text), the whole API suite, draft `M07-2b`, clean checks |
| 4 | #411 `claude/p4-meeting-minutes` | Minutes: draft, items, issue | **MERGE** | The walk on the running app, the whole API suite, draft `M06-3a` as 0102 |
| 5 | #500 `claude/p4-meeting-actions` | The life of an action | Approved apart from #411 | After #411: merge main, the whole API suite, draft `M06-4a`. `demo-story` stays red until #411 has its number |
| 6 | #506 `claude/p4-meeting-minutes-screens` | Screens for minutes and actions | Unfinished, does not type-check | Fill `draft.companies` and `draft.people` in the API, rebuild the contracts, the tests, the walk of the Tuesday example. A company that was not invited has no way to find minutes |
| 7 | #494 `claude/p4-daily-report` | The daily report | Written in part, no review | Four lint errors in `packages/contracts/src/site/reports.ts` (`message:` to `error:`), the whole API suite, mutation checks, a test through a real session, a security review (new definer function on attendance). Then its second half, amendments first. Draft `M06-6a` |
| 8 | #503 `claude/p4-staff-document-screens` | Screens of company and staff documents | Written, no review | An independent review of its three new reads (they return names), the whole browser suite, main merged after #423. Scan upload comes later |
| 9 | #505 `claude/p4-import-screens` | Work packages and locations from a file, on screen | Written, no review | The whole API suite, a security review (new routes, a file parser, two new dependencies), a file saved by real Excel, and the dialog fixes of #490 merged in |
| 10 | #502 `claude/p4-dxf-upload` | A DXF on a drawing or a submittal | Written, no review | A review, the whole API suite and the browser tests, one DXF through a submittal on a real server with the converter on. Open: may the consultant also get the CAD file? Today no |
| 11 | #348 `claude/p4-party-hand-over` | Hand-over of the records of a company that leaves | Second review answered, last look missing | Merge main (it is far behind), include the record types that came since (minutes, actions, RFIs, claims, blockers' screens), keep `owner_org_id` and the `originator` grant on the same company, one look at the security decisions named in its text, draft `P-HANDOVER`. Until then such a company can be suspended but not removed |
| 12 | #449 `claude/p4-drawing-notes` | Notes on a drawing outside a review | FIX | The points of the review (see above), a second look, draft `P-NOTES` |
| 13 | #416 `claude/p4-regulation-knowledge` | The regulation reference as a knowledge base | FIX answered, look missing | A look at points 1 to 9, its rulings are RULINGS §34. Its routes stay behind a switch that is off until a lawyer has looked at ADR-0008 H1 |
| 14 | #512, #510 Dependabot | New versions of the container images (#512 took the place of #431) | Not looked at | The pins in the compose files, the Helm chart, `render.yaml` and the Dockerfiles must move together (`scripts/check_image_pins.py`) |
| 15 | #432 Dependabot | NestJS 12.7.1 | Left out | It brings a second copy of `light-my-request`, and the type check fails. Update Fastify in the same step |
| 16 | #511, #513 Dependabot | Two libraries of the DXF converter | Not looked at | Run the converter tests with the new versions installed; both came right after the last merge |

Dependabot opens such pull requests by itself after a merge and may renumber them: look at the live list.

### Order of the migration numbers

Main ends at **0101**; the next free number is 0102. A numbered migration is named after its slice (`0058_m02_4a`), because its tests look it up by that name.

How a number is taken, by the worker or by the leader:

1. Merge main into the branch.
2. Run `scripts/renumber_migrations <slice>`, without `--name`. If it says that drizzle-kit wrote nothing, build the workspace packages first; they are stale.
3. Run the journal and draft checks and the tests of the files the merge touched. CI runs the whole suite.
4. The leader reads the merge with `git show --remerge-diff` and merges on green.

When a worker is refused a machine, the leader may merge the approved branch into its own branch, number it there and open its own pull request, as with #309, #312 and #320. Several approved branches can go together: merge them one after the other, commit after each renumber, have the conflicts reviewed, and tell every worker not to number.

**Trap:** a test that takes today from the UTC clock (`toISOString()`, `current_date`) fails between 20:00 and 24:00 UTC, when it is already tomorrow in the UAE. Use `dubaiDateOf` from `platform/calendar/civil-date.ts`. Three such tests turned `main` red on the evening of 23 December; #514 corrects them.

**Trap:** a test that injects a principal with roles proves nothing about a real session. Every new route needs one test through `SessionPrincipalSource`.

**Trap:** `workflow-engine.backfill.integration.test.ts` skips drafts. A new NOT NULL column on a table that already has rows fails only once the migration is numbered. Fill the rows in the migration.

### Audit

The reading of the audit (L-068) is finished, and every fix was given out; what is still open of it is in the small things of the pending builds. No fault gives one company the data of another. Findings stay out of this repository until they are fixed (L-008): where a row above says "ask the leader's session", the detail is only there and in the closed review.

## How to resume

1. Read `CLAUDE.md` (it loads this file), then `docs/LEDGER.md` in full and `docs/CHAT_HISTORY.md`, then `docs/design/RULINGS.md` and `docs/AGENT_PLAYBOOK.md` §9.
2. Look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List the open pull requests: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open&per_page=100" --jq '.[] | "#\(.number) \(.head.ref) \(.head.sha[0:7]) \(.title)"'`, compare with the table above, and read "Handover (closing)" at the top of each before you touch it.
4. Give each open pull request one worker, or do the small ones yourself: merge main first, close the points, one independent review, clean checks, then the migration number and the merge.
5. Start new slices from the pending builds. There is no limit from the owner (L-105); about 29 cloud sessions run at once. Check all of them every 10 minutes, each by its own ID, because the list of sessions shows only a part (L-093).
6. Set up the reminders again: the handover every 30 minutes (L-067, L-069). They belonged to the session that closed.
7. Before pushing, run `make check`.
