# Handover

**Last updated:** 2027-01-02, 12:21 UTC. The pause of L-098 is over (L-100): `session_01VEtrwmD8H1mTM4H1yxdRJH` leads again with about 29 workers that have a place; one (W7 at the moment) waits for a place. Merged on 1 January: #520 (corrected tests, CI, documents), #559 (ten approved pull requests); package 2 (#592: pins, progress curves, the bases of chat, search, assistant and handover), merged at 22:41, `main` is `2b20d87c`. Package 3 (#655, 24 approved pull requests) was merged on 2 January at 03:30 with every check green: Package 4 (#746, 21 pull requests) was merged at 09:45 and package 5 (#818, 18 pull requests) at 11:21, each with every check green: `main` is `4e9851a2`. Proven in the sense of L-107 by the list of the tester (#528): **56 of the 174 slices of release 1** (2 January, 12:07 UTC). The demo on Render is deleted (L-102).

Everything you need is in the repository: this page, [the full list of pending builds](product/pending-builds.md), `docs/LEDGER.md` (L-001 to L-109), `docs/CHAT_HISTORY.md` (what the owner and the leader said, with every promise), `docs/design/RULINGS.md` (§1 to §35), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9. What each merged pull request brought is in `docs/archive/handover-2026-12-23.md`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation). While work runs it is
brought up to date every 30 minutes (L-067, L-108).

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
- The tests run in six parallel parts, five of them for the API (`test-parts` in `ci.yml`). `test` is the required check and fails unless every part succeeded. When a part comes near its 20 minutes, add a shard; do not raise the limit.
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
2. **Finish the open pull requests** in the order of the table of reviews. Most are written and need one correction, a review or a clean run of the checks.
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

`main` is at `4e9851a2` (#818); look at `git log origin/main` for the newest. Thirty-six Sonnet workers were opened as cloud sessions, children of the leader's session, each with the standing brief of `docs/AGENT_PLAYBOOK.md` §10. They report only at the top of their pull requests. Check each by its own ID every ten minutes (L-106).

| Worker | Session | Lane, in order |
| --- | --- | --- |
| W1 | `session_01VEtrwmgcWA5gdxPn5tgnHH` | #505, set-up corrections (`claude/p4-setup-fixes`), screen of the project stage, roles of a company |
| W2 | `session_01VEtrwjeaRa6qkKar69Hswv` | **Lost its place at 20:05;** its messages are stored. #599 (corrections of inspections), #501, rest of M07-2a |
| W3 | `session_01VEtrwjEngZMcZzC47PXbaR` | #500, #506 (both ready), then material samples: M16-1a (on the branch of #557), M16-2a, M16-3a, M16-4a, M16-5b |
| W4 | `session_01VEtrwoSJ6tr7i7XDWYdzKJ` | #494, amendments of the daily report, M06-7a |
| W5 | `session_01VEtrwn3k1EVYueWTebdih4` | #503, #556, #537, then private attachments (also for M11-9 and payroll) |
| W6 | `session_01VEtrwnHEMgsFZXFrsx9p9s` | #449, #530, #502 |
| W7 | `session_01VEtrwnhwQnn7KURjHu2VQv` | #524 (approved), #542, then M15-5a |
| W8 | `session_01VEtrwnUdi9HoWLzgPDUcUK` | #523, mail (P-NTF3) |
| W9 | `session_01VEtrwjbMSznKEk7EzsjD8R` | #527, #531, #577; next the widgets whose data is on main, in three groups (W05, W06, W27, W32; then W14, W22; then W07, W19). |
| W10 | `session_01VEtrwm9tZxarAqz2HPeeBg` | Corrections of #532 and #544, #547, then the form builder (M18-6b), M08-5a |
| W11 | `session_01VEtrwmmde3Zd5wzv8kV2bJ` | #529, #536, #563, #574, then M04-7a, M04-8 |
| W12 | `session_01VEtrwmAK7AhcX6BTMQwQF9` | Variations: #538, #561, #571 |
| W13 | `session_01VEtrwitnuLuYU6rNGNhYBR` | #557, optional location of a submittal, then the specification (M23-1a to M23-2a) |
| W14 | `session_01VEtrwkc3e8fAkWaPZZuzAk` | Authorities: #548, then M12-3a, visits, fines, M12-5b |
| W15 | `session_01VEtrwkqDQ81beqJYQ1EmdS` | Client decisions: #566, M17-4a, M17-2a, M17-3a, M17-5b |
| W16 | `session_01VEtrwjcKjEUiHhkapC7AMn` | Handover: #546, M15-2a |
| W17 | `session_01VEtrwoAQsprx9uTPyBWgU7` | Safety: #551, incidents |
| W18 | `session_01VEtrwmAps5RyvLzYpgztBY` | Chat: #573, then M21-3a in three parts |
| W19 | `session_01VEtrwkJziq2c5p39xvA3Nx` | #416, #541, #568, then M19-3a, M19-4b, M19-5a |
| W20 | `session_01VEtrwkvFmEF8i768zSmAKZ` | #348 and its second stage, #562, claim screens |
| W21 | `session_01VEtrwo2BmYwqDSpPyBaAyg` | Tender: #565, M14-3a |
| W22 | `session_01VEtrwnxaUF73mKuthNSQA8` | Quality: #549, #569, M07-3a |
| W23 | `session_01VEtrwkNSqXCYK3Zwk87DBv` | Attendance: #545, #606 (M10-6b), #616 (M10-4a), then M10-5a, M10-7a, labour counts of L61-WIDGET |
| W24 | `session_01VEtrwjKTUjoZuF1FCUrC7g` | Search: #552, text of files; M11-9 after the private attachments |
| W25 | `session_01VEtrwmsuAgEjgrmgaBJzDX` | #567, #582 (QR on drawings), #594 (P-MEDIA), then the hints (M20-1a, M20-2a, M20-3a) on the base of package 2 |
| W26 | `session_01VEtrwoFqoHiZ4w4fjeE8bH` | #534, #570, one general way of signing, then stamps (M03-5a) |
| W27 | `session_01VEtrwj6nxy3shnuNc2q3Uu` | Runs again since 20:05. The API tests with an empty `client/` folder first, #540, #585, Dependabot (#510, #511, #513, #603, #604), P-GOV, then a restore drill |
| W28 | `session_01VEtrwmWpQE635WATRfWeWH` | Programme of R2: #522, #525, #550, #553, #560 |

W31 to W36 never got a place and are archived; their lanes are with the workers named in "Lanes that moved" below.

W30 (`session_01VEtrwnmM3Xz3wqrxzMdFNP`: contracts, certificates, bonds and risks of R2) runs since 18:36.

**W37, the tester of `main`** (`session_01VEtrwnvmpzwxHcTxhppMC9`, L-107): walks the whole product from an empty database as every party, keeps `docs/testing/proof-of-main.md` and corrects what it finds. It took the place of W29, whose session is archived: the bill of quantities stands on `claude/p5-boq-design` (#521, review says FIX) and `claude/p5-boq-structure`, and goes on when a place is free.

**Found on 1 January:** Web e2e was red on `main` because a browser test typed the date 30 December 2026. Two API tests (`blocker-choices`, `blocker-files`) typed the same date. All are corrected on `main` since #520; W37 looks for more dates that expire. GitHub runs only about five of our jobs at once: W27 makes the browser checks run on pull requests that are ready, and splits them.

**Without a worker yet:** M23-6a (rest), M23-7a, M23-7b, M23-9, the bill of quantities and release 5. Given as the next slices on 1 January at 22:45: M23-3a and M23-5a (W13), M12-4a (W14), M13-7a (W12), M03-7a (W26), M08-4a (W17), M20-3a and M20-4a (W25), L61-WIDGET (W9), M10-5a and M10-7a (W23), M01-5 (W27), M11-9 on #601 (W24), the sealed bids of M14-3a (W21), the second stage of the hand-over (W20).

**Decided:** the consultant who reviews a document may also download its CAD file; a client and other contractors may not (#502).

The twenty sub sessions of 21 to 23 December are archived (L-101). Eighteen of them carry a mark that some local commits were never pushed. The ones looked at belong to slices that are on `main` or in an open pull request; not every branch was compared.

### The packages

GitHub runs about five of our jobs at once, and a full run has more than twenty. So the leader joins approved branches into `claude/nifty-galileo-ulmd49`, where the checks run once for all of them.

**Package 1, #559, is merged** (`e616fd82`): #411, #539, #526 with #495, #490, #555, #533, #554, #558 and a faster check of the demo data; migrations 0102 and 0103. W37 walked exactly that content: an upgrade with data, set-up from empty, an inspection from request to result, minutes, the owner's tender. Nothing serious was found; two small faults (F-7, a refused person reads "could not be loaded"; F-8, the direction of English text on an Arabic page) are with W37. It counts as proven only when its refusals and both languages are walked too.

**Package 2, #592, is merged** (`2b20d87c`, every check green): #564 (stage gate of submittals), #530 (pins on the drawing page), #529 (curves, `0104_m04_4a`), #543 (base of chat, `0105_m21_1a`), #552 (search, `0106_p_search`), #541 (base of the assistant, `0107_m19_1a`) and #546 (handover items, `0108_m15_1a`). Main ends at 0108; the next free number is **0109**. The seven pull requests are closed, every worker was told to merge `main`, and W37 walks it. Until then it counts as not proven.

The automatic reviewer raised 28 points on #592. None lets a company see what it may not, and none held the package. They are with the workers as follow-ups: chat (W18, two that block #573: a race when somebody leaves and returns, and one direct message per pair of seats), handover (W16), search (W24), pins (W6), assistant (W19, into #568), curves (W11, into #536). These areas stay **not proven** until the corrections are merged and walked.

The reviewer read `10f63ee0` again and raised 17 points and three about speed, and advised to hold the merge. The leader did not hold it: chat has no routes, the other new parts have no screens, and nothing is deployed. All points are with the same workers; #613 holds those of the handover. The chat race must be fixed before #573 is merged.

**Package 3, #655,** on `claude/nifty-galileo-ulmd49`, holds 23 approved pull requests: #578, #610, #572, #600, #657 (the tester's corrections, an answer while suspended, pins offered only where the role reaches), #522 and #525 (programme design and calculation), #449 (`0109_p_notes`), #545 (`0110_m10_3a`), #527 (`0111_m09_3a`) and #531, #524 (`0112_p_doc2`), #573 (`0113_m21_2a`) and #583, #549 (`0114_m07_4a`) and #569 (`0115_m07_7a`), #538 (`0116_m13_1a`), #565 (`0117_m14_2a`), #416, #534, #502, #561 (`0118_m13_2a`), #571 (`0119_m13_3a`). After it the next free number is **0120**. When it is merged: close those pull requests with a comment, tell the workers to merge `main`, and let W37 walk it.

**Approved for package 4:** #536 and #563 (W11, both hold `main`). Once their branch holds `main`: #550 (W28; read the change of `schedule:assign_owner`), #566 (W15), #548 (W14), #585 after #540 (W27), #613 after #597 (W16), #614 after #590 (W14). **Before pushing a package** run prettier, eslint and markdownlint on every changed file, and build the packages before the type check.

### State of the reviews on 1 January 2027, 23:50 UTC

The exact points of each FIX were sent to the worker's session. Look at the top of the pull request for the newest head. None of these is built in the sense of L-107.

| PR | What | Result |
| --- | --- | --- |
| #597, #613, #624 | Handover: packages, rules, certificate | FIX, **MERGE**, FIX. Blocking: a database with a submitted round does not upgrade; who recommended once is offered no step in the next round |
| #545, #606, #616 | Who is on site; its screens; import of a terminal's file | **MERGE**, FIX, FIX. Blocking: raw codes on the emergency list; a rejected file still puts people on it |
| #566 | Client decisions | **MERGE** once it holds `main` |
| #540, #585, #630 | Tools for releases; images; database pins | FIX, **MERGE** after #540, FIX. Blocking: a login in the address of a copy is printed; a guard has no test |
| #550 | Programme: tables and routes | **MERGE** once it holds `main` |
| #523 | Delegation and pause | FIX, small: a long "X for Y" stops the stamped file; the due date is lost after a question and a decision |
| #551 | Permits to work | FIX, blocking: the holder gets round a consultant's stop by closing the permit |
| #501, #506 | Files of an inspection; screens of minutes | FIX, blocking: old drafts get 404, a company that joins later cannot read the files, photos cannot be opened; typed text and Arabic text are lost |
| #553, #560 | Import and export of programme files | FIX, blocking: links vanish without a word, too much memory, a second import drops Arabic names |
| #594 | Videos and voice notes | FIX, blocking: a whole copy of each video in memory |
| #494, #575 | Daily report and its corrections | FIX, blocking: after a return the contractor cannot correct; a foreman cannot write in a report of another; the limit by discipline |
| #584 | Deciding on a deviation | FIX, blocking: companies outside the contract can read the owner's approval flags in the database |
| #557, #579, #609 | Kinds of submittal; check of the register before sending; baselines and routing | FIX each. Blocking: the stamp shows the milder of two codes; a drawing that is not a PDF can never be sent; the register check trips over its own sheet |
| #348, #562 | Hand-over of a leaving company; its second stage | FIX: merge `main`, name the record kinds of minutes, notice for who joins later; the sign-in cards can be passed by after a sign-out |
| #548, #590, #614 | Authority approvals; inspections; visit periods | **MERGE**, FIX, **MERGE** after #590. Blocking: a cancelled re-inspection ends the chain for good |
| #505 | Import of the structure from Excel | FIX: number cells become wrong codes; 5,000 rows take far too long |
| #568 | Questions to the assistant | Corrected, second look by W25 |
| #532 | Filled-in forms | FIX: after an upgrade nobody else sees the three shipped forms; the list is slow for other companies; drafts only hidden by the application |
| #500 | Actions from meetings | FIX, blocking: people limited to a discipline or place cannot add or see the evidence; the named person is not checked for files |
| #544 | Screens to fill in forms | FIX, blocking: a failure stands against the wrong row; saving without a signal hangs; signing out deletes kept answers |
| #588 | Site settings with several contractors | FIX: the rule for the host (see the decisions), the reason on screen, a lock on the count |
| #503, #556, #537 | Staff document screens, inductions, expiry dates | FIX, small |
| #536, #563, #574 | Milestones and alerts; who answers for what; progress page | **MERGE**, **MERGE**, FIX. Blocking: people limited to a discipline get a page that only fails |
| #671, #672, #623 | Who receives minutes; run as every person; screens of samples | Review runs (local Sonnet agent) |
| #503, #556, #537, #601 by W8; #567, #570 by W5; #599, #602, #608 by W6; #494, #575, #632 by W20; #348, #562 by W1; #607, #596, #598, #612, #615, #611 by W19 | | Review runs in the session of a worker who did not write it. The verdict is the last message of that session, not on GitHub |
| #547, #568, #576, #580, #581, #582, #586, #587, #588, #589, #591, #595, #505, #532, #542 and every pull request from #617 on except the ones above | | Ready, wait for a reviewer |

**Not ready yet:** #605 (incidents), #528 (the tester's list); #521 (no worker, review says FIX).

**The automatic reviewer read #559** and raised 35 points, four of them rated major. None lets a company see what it may not. The leader confirmed three majors in the code: a half-filled follow-up action of an inspection result is dropped, places are offered for the wrong discipline, and a company that missed very long minutes cannot be given its copy. The fourth, a checklist answer that is not saved when the request is sent, is with W2. All points are with W1, W2, W3, W27 and W37 as follow-ups with tests. Inspections, set-up and minutes stay **not proven** until these are merged and walked.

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
- Dashboards: a decision names the person only inside the reader's own company, other companies by name; at most three widgets of one reader are read at once (M09-3a).
- Releases: the manifest of a client copy holds no contacts; "trimmed" means switched off, no code is taken out; the record of a release stands in its tag (L59-RELEASE).
- Programme: `programme` names the company that owns it. Another main contractor gets "not found". An activity has at most one primary and one secondary constraint.
- Search: generated columns take the place of the separate index of ADR-0016; the amendment is written in #552.
- Submittals: one person never answers both the consultant's and the safety review (M02-6a).
- Assistant: nothing goes to an outside model before personal data is taken out; it uses the reference of rules within RULINGS §34 (M19-2a, M19-5a).
- Dashboards: stored preferences are not in #531; ADR-0005 gets its amendment first (leader).
- Client decisions: overdue is a mark, not a blocker, for now (M17-2a).
- Who is on site: the list says how old the data of each gate is (M10-3a).
- Signing a decision on any record is one general way in the signatures module, built by W26 after #534. Until then no variation can be approved; M15, M16 and M17 use it too.
- Chat: contract channels and reach flags move to release 2, because subcontractors have no login (L-061). A direct message belongs to two seats (person and company).
- Minutes: a suspended company that would have received them is recorded as held back, and gets its copy when it is reinstated.
- Dashboards: the front page of a project stays the landing until its widgets are built; M09-6a waits for them (M09-5b).
- Going back to code before migration 0103, once a tender of an owner exists, means restoring the backup: the older code cannot list such tenders.

- Alerts of the programme: a consultant limited to disciplines gets the alerts of project-wide milestones, and those of activities only for their disciplines (#536).
- Mail: no address of a user is stored; it is asked of the sign-in server at the moment of sending (#581).
- Dashboards: at most three reads at once for one reader, and a limit for the whole process below the size of the connection pool (#527).
- Cost of a non-conformance: the audit holds a keyed hash of the earlier and the new decision, never an amount; only the employer of the contract records it, not the PMC (#569).
- Delegation: both persons must be allowed at the moment of the decision, and the sealed evidence says who acted for whom. An open question does not stop the person who asked, and closes with the decision (#523).
- Evidence of signatures: of an earlier signer of another company it gives only position, digest, company and time (#534).
- Site settings: with more than one active main contractor only the client side, and people of the host who may edit the project, change the settings of the whole project (#588).
- Variations: none becomes approved without a signature, whoever decides; until signing of any record exists, the owner always decides (#561). Only a party of the contract raises a substitution or value engineering on it (#571).
- Daily report: a return opens the section of the compiler again. The limit to own records counts on lines and files, not on the report. Amending stays with the author of the section and the contractor's project manager (#494, #575).
- Submittals with a safety review: no approving stamp or sheet exists before both reviews are in, and it shows the worse code (#557).
- A drawing sent as DXF without a PDF made of it cannot be sent for review (#502).
- Handover: a stand-in reviewer is a consultant whose role covers the design or the supervision of the item; otherwise the item says that no reviewer is appointed (M15-2a).

**Decided on 1 January between 19:15 and 19:45:**

- Authorities: a reference is unique among the documents in force; a correction is a new row that names the old one. A document in force stays until the new one is clean and accepted. The register is not narrowed by trade or place (#548).
- Client decisions: a design sub-consultant does not raise one (#566).
- Incidents: the private record of an injured person stays with the company that holds it, without grants; the client side and the consultants see the incident without the person (#605).
- Permits: the list of the team stays with the holder (#551).
- Chat: a company that is new to a channel reads only from the moment it joined (ADR-0020 is to be amended); the screens come before the threads on records (#595).
- QR on drawings: no page without a sign-in (L-033). Voice notes: the ogg files of phones are accepted, webm is not (#594).
- Assistant: the budget is 0 until somebody sets one, and a question is checked against the budget as it stands at that moment (#568).
- Import of the structure: a number or date cell is refused as a code, with the cell named (#505).
- Requests for information: an answer goes through while the asking company is suspended; that company gets the files when it is active again (#600).
- Transmittals: who may submit may open the register, reading only what its company may. The database refuses an acknowledgement in the name of another person (#542).
- Material samples stand on the kinds of submittal (#557); none is approved without a signature (M16).

**Decided on 1 January between 19:45 and 20:15:**

- Site settings: besides the client side, the leading project role of the host may change them, whatever its party type; the PMC and the cost consultant may not (#588).
- Staff documents: people are listed by name, with a search. A worker who returns gets a new record. The last day is not before the first and at most a year back. A suspended company sees no numbers. The trade licence stands on the page of expiry dates of the company (#503, #556, #537).
- Form builder: a published version never changes; no formulas and no scripts (M18-6b).
- Filled-in forms: a consultant or client who joins or returns later gets copies of the submitted forms. A draft never stands in a row that another company can read (#532).
- Meeting actions: if the named person has left, the reminder goes to the project manager of that company. Sending back gives a notice. One person who reports and accepts is shown as self-checked, and only when nobody else can accept (#500).
- Snags: the developer's representative may waive a snag and gets `snag:close` (#607).
- Programme: the client side or the host may name another main contractor as owner when the first one leaves; the history stays. The own-company view is enforced in row security (#550).
- Search: records that match every word come first under the limit, partial matches fill the rest (#552, follow-up).
- Hints: off until somebody switches them on; they stand on the base of the assistant (M20).

**Decided on 1 January between 22:40 and 22:50:**

- Permits: a second contractor may stop the permit of another (safety first); only the side that stopped it, or a consultant, lifts it. A stop of a consultant or the client stands beside that of the contractor. A renewal needs a second person. A contractor sets only stricter gas limits, for its own permits (#551). No kiosk route for now (#638).
- Tender: the weights of the criteria add up to 100 at issue (#565, #598).
- Authorities: visits and penalties are open to seats limited to trades or places. Who joins later gets the amount only as client, host main contractor or penalised company (#649).
- Site inspections of the consultant: with several main contractors the consultant chooses at submission which one gets it. The design manager reads only (#650).
- Hints: no "general practice" label. A company may load its own written house rules, and the hint names the rule (#619).
- Submittal dates: the project manager of the lead consultant may move the due date of a review too; ADR-0014 is to be amended (#570).
- Programme: an import keeps Arabic names and responsible companies by the activity code, and lists first what it cannot match (#560).
- Variations: a bare figure after a price word is refused in free text, with the lists in #561.
- Staff documents: a company with nobody in the two roles gets a notice to its administrator (#537).
- Import of a terminal's file: for workers of another company only the number of rows is shown (#616).
- Hand-over of a leaving company, second stage: the owner of a record moves with its rights; claim amounts never move (#348).

**Decided on 1 January between 23:10 and 23:50:**

- Revoking a signature (M03-7a): the design manager or resident engineer of a consultant, the project manager of a contractor, the developer's representative; always of the signer's own company, never the own signature.
- Due date of a review (#570): no new role; the design manager for design reviews, the resident engineer for supervision reviews.
- Who is on site: the company that holds a worker sees the name of the gate where its own worker swiped. Nobody drops off the emergency list after 16 hours; the person stays on it, marked "no exit recorded".
- Variations: after a price is submitted the owner rejects, the consultant may only return. Deviations wait for signing like variations; no switch of their own.
- Authorities: where an item needs acceptance, one person never records the result and accepts it.
- Handover: after the certificate no new required item; the meter never falls because of one.
- Submittals: a routing rule moves only the consultant's review, never the safety review.
- Blockers (F-10 of the tester): in every company that holds a blocker, the client side included, the person who leads the project for that company acknowledges and clears it; for the developer that is the representative. Design note BR-2 is to be amended with the correction (W37).
- The bill of quantities goes to W9 (#521 and `claude/p5-boq-structure`), because the dashboards wait for package 3.

**State on 2 January, 12:21, second update (it goes before the first one of 12:21 and all below).**

- **Proven: 56 of 174** (#528, `804ba32a5`, package 5 walked on `main`). New: P-MFA (second factor), M18-3a (filling in and submitting a form) and L61-SITE (inspections of the consultant). The last two were walked through the server only; their screens come with #544. Also passed: notes on drawings, a blocker raised without signal, and the upgrade of an installation with data to package 5 (205 to 222 tables, no row lost).
  - Failed: M03-5a (nobody can create a company stamp; #852, in package 6), M04-6b (#820, in package 6), M11-7b (W5).
  - Not proven, with what is missing: M13-2a (signing a variation works in both languages; "prior approval" and the new plan of the chain were not found), M02-6a (#866, #871), M02-10a (no check of stamps, no screen for the rules), M02-7a (effect of a routing rule), L59-RELEASE (only a dry run).
  - The upgrade runbook does not say that the lists must be filled again and the second factor set up. W27 corrects it.
- **Package 6, #860, `3b04367de`:** four checks green, the others run or wait, none failed. The browser suite and all database tests run on the leader's machine; the first browser part passed.
- **Package 7, on the leader's machine:** #851, #805, #822, #871, #873, #842. #870 was read and waits for #692; #843 and #858 wait for their reviews.
- **Approved since the first update:** #605 (`381a646dd`), #842 (`d6a408459`), #840 (`cc933101f`, after the pull requests it stands on), #850 (inside #628), #836 (W28, one rollback note to correct).
- **Ready:** #679 (`18f903345`, hand-over, whole API suite passes; W20 adds the name of the sender), the payroll stack on package 6 (#764 `ce4c2986c`, #804 `07c3b3c75`, #833 `e4d9c193f`, #857 `4198845df`).
- **Given out:** W27 review of #867, the language of the sign-in pages, the warning "telemetry scrubbing failed"; W25 reviews of #865 and #861, the hints onto package 6; W16 a walk of the payroll story, then the payslip; W20 a screen to remove a company; W26 review of #862.
- **New:** #866 (a submit without an activity names the field), #867 (Ogg voice notes), #868 (the reason of a cancelled inspection is kept), #875 (the contractor values its bill into a payment certificate). 289 are open.
- **No place:** W1.

**Decided on 2 January after the first update of 12:21:**

- Hand-over of a leaving company: a record keeps the company and the person that sent it; a second line names who holds it since the hand-over.
- Inspections: the inspecting company reads why a request was cancelled, the client does not (#868).

**State on 2 January, 12:21 (it goes before the block of 11:49 and all below).**

- **Proven: 53 of 174** was written here; the list of the tester already said 56, see the block above. `main` `4e9851a25`.
- **Package 6, #860, has a new head: `3b04367de`.** The checks of `d998cd078` found three faults, all in tests, none in the product. All are corrected, and every check runs again:
  - The invented drawings of the browser tests lacked the field `contractRevisionPending` of #694, so no drawing screen opened. They are typed as the API's answers now, so the type check finds the next missing field.
  - A test of the programme files measured time and failed on a slow machine. It counts now: ten repeats of a period fit, the eleventh is refused. Without the guard it fails.
  - A test database was stopped while the server still held a connection that had just been ended, which ended a run with all 2,225 tests passed in an error. The shared helper waits for it now (`test/support/infrastructure.ts`).
  - Passed on the old head on GitHub: the other API parts that ran, lint, type check, images. Passed on the leader's machine: the first browser part and every drawing test. The other browser parts and all database tests run there.
- **Trap:** run the browser suite before the first push of a package. This package was pushed while it was still running.
- **Package 7** is started on the leader's machine on top of package 6 (`claude-local/p7-bundle`, not on GitHub): #851 (`c8a44ac00`), #805 (`ef3e3d266`), #822 (`147bd2adc`).
  - Its authors merge package 6 into the larger ones now: #500, #506 (W3), #692, #696 (W24), #348, #679 (W20), #551 and its stack (W17), #804, #833, #857 (W16), #755, #802, #815 (W21), #581, #523, #644 (W8), #505 (W1, stored).
- **Approved since 11:49:** #544 at `ead34b98e` (moved since by tests, `eb128b0e4`), #799, #779, #809, #523 (W19), #605 and #842 (W20), #715 and #706 after #641 (W7). #805 and #822 were read by the leader.
- **Sent back:** #547 (its merge; W10 pushed `0154352c2`), #819 (W21).
- **The assistant was walked** for the first time, with a stand-in for the model (#859, W19): in both languages names, the phone number and the amount never reached the model. Not shown: a real model, a person without the permission, an e-mail address. It has no settings screen yet; W19 builds it.
- **New:** #861 (alert for a missing daily report), #862 (placing a stamp by hand), #865 (client decisions: question back, due date), #870 (action of a checker who lost the role), #871, #873 (small corrections), #872 (issuing a design drawing for tender), #874 (comments on minutes). 288 are open.
- **No place:** W1.

**Decided on 2 January between 11:49 and 12:21:**

- Voice notes: a file declared as `application/ogg` or `video/ogg` is accepted too when its bytes are one Opus stream; it is stored as `audio/ogg`. A real Ogg video stays refused.

**State on 2 January, 11:49 (it goes before the block of 11:35 and all below).**

- **Proven: 53 of 174,** unchanged. `main` `4e9851a25`: 25 checks green, the last one waits for a machine.
- **Package 6 is #860,** branch `claude/nifty-galileo-ulmd49`, head `d998cd078`, ready, 523 files, 28 pull requests, migrations 0136 to 0143.
  - Passed on the leader's machine: type checks, lint, format, 2,802 web tests, the structure and migration tests of the API, both web builds (first load 193.9 KB of 200 in the demo build). Running there: the browser suite and all database tests.
  - The automatic reviewer skipped it, because it has more than 500 files. Each part had its own review, and an independent reader checked six of the joins made by hand.
  - Merge it when every check is green; no push to its branch before that unless a check finds a fault. Then close its 28 pull requests, merge `main` into the handover branch, tell the workers, and let W37 confirm it on `main`.
- **Package 7 gets, besides the candidates of 11:35:** #858 (W13, the 19 points of the review of package 5 in document control), #843 (the rehearsal of an upgrade now runs to its end, way back included), #844 (W10), and one later commit of #851 (`c8a44ac00`, tests only).
- **New:** #853 (casting windows), #854 (screens of a hold point), #855 (checking bids for prices before the evaluators read them), #856 (widget of the project organisation), #857 (pay terms and the calculation of a month), #858, #859 (a stand-in for the AI model, for tests only). 274 are open.
- **Reviews given out:** W24 #858 first; W5 #833, #857; W25 #859; W28 #829, #836, #843; W1 #846, #849.
- **W37** finishes package 5 on `main`, then rehearses #860: the upgrade with data, suspending a company, a company stamp, attendance and chat screens.
- **No place:** W1.

**State on 2 January, 11:35 (it goes before the block of 11:25 and all below).**

- **Proven: 53 of 174** (#528, `31d6e786b`). New: M02-9a and M09-3a, walked on `449da131d`. M04-6b (#820, in package 6) and M11-7b (W5) still fail. Package 5 is being walked on `main`.
- **Fault on `main` since package 5, found by W37:** nobody can create a company stamp on storage with the shipped policies, because the copy for the virus scanner is written with the wrong storage identity. The correction is #852; the leader has read it and joined it into package 6.
- **Package 6** is on `claude/nifty-galileo-ulmd49`, without a pull request yet: `a0876cf82`, then three late corrections (#851, #852, #825) that are still only on the leader's machine. Type checks, format and lint passed; the unit tests, both web builds, the browser suite and the database tests still have to run. Open its pull request once the quick ones are green.
  - It holds #516, #593, #604 (libraries), #719, #787 (suspend a company), #820, #628, #748, #687, #580, #785, #689, #773, #694, #742, #577, #594, #793, #550, #553, #747, #613 with #597, #606, #595, #851 (six parts for the API tests, the client copy on its own), #852, #825.
  - Migrations 0136 (P-SUSPEND), 0137 (P-IFC), 0138 (M13-1b), 0139 (P-PROG), 0140 (M04-7a), 0141 (M15-2a), 0142 (M21-3a), 0143 (P-MFA2). After it the next free number is **0144**.
- **Package 7, candidates:** #566 (moved out of package 6 for its size, W15 corrects), #581 and #523 with #644 (W8), #500, then #506, then #692, then #696, then #705; #544 with #547 (second look runs), #844 (W10) and the correction of W13 for package 5, #551, #804, #616 with #680 and the purchasing stack (W23), #348 with #679, #505, #802, #815, #822, #685, #803, #805, #809, #817.
- **Approved since 11:17:** #692 at `13b4134c7`, #696 at `40bbd5abf` (W24); #551, #804 at `edb250954`, #705 at `3c6b9e57f` (W23); #628 (W12).
- **Sent back with the points:** #832 (W30: a negative earlier total is refused), #816 (W21: one confirmation ends in a server error, a required bid bond is stored as not required), #835 (W9), #837 (W10), #824 (W8): tests only.
- **New:** #844 (long answers in forms), #845 (gap calendar of the daily report), #846 (look-ahead list), #847 (approval and print of minutes), #848 (closing requisitions and orders), #849 (widget of handover prerequisites), #850 (testcontainers, already inside #628), #851, #852. 266 are open.
- **Given out:** W1 #846, #849, walk of suspending a company; W24 `main` into #692 and #696, then #845, #847; W23 `main` into its stack, #736, #759, receipts; W12 number of the contract in the pattern of #839, upgrade test, then the screens that sign a variation and a deviation: without them nobody can use the signing; W10 #844, `main` into #750; W27 #843, #826; W26 #685, #620, #717.
- **No place:** W1. Its next task is stored in its session.

**Decided on 2 January between 11:17 and 11:35:**

- Meeting actions: naming a checker restricts nobody, every role that may close an action decides. When the named checker lost that role, the action shows for everybody of that company who may close actions.
- Variations: new records carry the number of their contract, so that no two on a project show the same number. Records that exist keep theirs.

**State on 2 January, 11:25 (it goes before the block of 11:17 and all below).**

- **Package 5, #818, is merged:** `main` is `4e9851a25`, its content equals the tested head `8c01e1148`. The repeated part passed, every check was green. Migrations end at 0135.
- **Its pull requests are closed,** all but #580: that one holds a later correction of the design text and joins package 6.
- **Nothing of it counts as proven yet** (L-107). W37 walks it on `main` now. Known gaps until their corrections are in: a form with very long notes cannot be submitted (W10), the rehearsal of an upgrade does not run (#843, W27), and no installation signs a variation before #825 (W26).
- **Next:** the workers merge `main`; the leader builds package 6 with fewer than 500 files.

**State on 2 January, 11:17 (it goes before the block of 10:50 and all below).**

- **Proven: 51 of 174,** unchanged.
- **`main` `449da131`:** all 28 checks green.
- **Package 5, #818, head `8c01e1148`, is not merged yet.** Every check is green but `test (api 1 of 5)`. It reached its limit of 20 minutes on a slow machine: 2,825 tests had passed, and the script that runs them as a client copy was still at work. The failed jobs were started again **once** at 10:59. If the part runs into its limit again, do not start it a third time: split it in `ci.yml` on the package branch (the client copy as a part of its own, six parts for the API).
  - On the leader's machine all five parts of the database tests and the demo part of the browser suite passed on this head, but for the DXF converter file, whose program is not installed there.
  - W14's second look at #661 (`2708d8de3`) says MERGE. Nothing else holds the package.
  - The automatic reviewer found one more small point: the private detail of a signature is encrypted under the name of the wrong table for one class of records. W26 corrects it in #825; it must be in before an installation signs a variation.
- **After #818 is merged:** close its 18 pull requests with a comment, merge `main` into `claude/leader-handover`, tell W22, W26, W1, W13, W27, W28 and W37, and build package 6 with fewer than 500 files.
- **Approved since 10:50, for package 6 or later; an arrow means "after that one":**
  - Signatures and drawings: #685 `917774bce` (with the second factor and a notice added by W26), #822, #689 (now `0ff267b2f`, one more correction).
  - Tender: #802 `13b029199`, #815 `349d509e2`.
  - Hints and search: #636 (needs a correction) → #658 `1b8b6f58b` → #760 `a8b49b550`; #748 `6201d729e`.
  - Others: #787 `805a7507c`, #628 `191a95807`, #719 `f97b06e5c`, #505 `eee427491` (once numbered), #812 `9fef7601e` after #551, #605 and #782; #348 `97d78d0a4`, whose whole API suite passes.
  - Libraries: #516, #593, #604. #517 is on `main` already. #511, #513 and #518 are replaced by a pull request of W27.
- **Sent back with the points:** #542 (W7: a consultant cannot approve while the contractor is suspended), #636 (W25: a hint can name a standard it does not prove), #620 (the holder is offered a step that is always refused), #621 (W18: marking a long run of notices read takes too long), #733 with #721 (W13: "Issue" can publish a text the person has not seen), #736 and #759 (W23, tests only), #826 (W27: a second camera prompt), #825 (W26: its column into a migration of its own).
- **New:** #828 (export of the audit log for security monitoring), #829 (release of a hold point with a signature), #830, #835 and #840 (widgets: non-conformances, variations, permits), #831 (the inspection branches joined), #832 (arithmetic of a payment certificate), #833 (routes and screen of a pay run), #834 (adjusting the prices of opened bids), #836 (official references of a project), #837 (filters of deliveries), #838 (signing the decision on a deviation), #839 (numbers counted within a contract), #841 (corrections of the authority register), #842 (a project page opened while signed out), #843 (corrections of the release tools). 275 are open.
- **Reviews given out:** W1 #835, #837; W5 #838, #833; W6 #644; W8 #828, #834; W20 #605, #842, #840; W22 #831, #830, #814; W24 #692, #696, #832; W28 #829, #836; W30 #709 (only what changed), #839, #841.
- **Slices given out:** W3 approval of minutes and their PDF; W6 placing a stamp by hand, then "issued for tender" on the screen; W16 pay profiles, without which no pay run can be calculated; W22 the screen of hold points; W27 the split of the API tests; W30 tables and routes of the payment certificate; W14 the casting window (M12-4a); W37 more rows of `main`.
- **No place:** W15.

**Decided on 2 January between 10:50 and 11:17:**

- Signatures: revoking one asks for the second factor, and the other companies get a notice.
- Tender: whether a company accepted or declined an invitation is private in the audit log until the opening. The prices are not opened before the technical evaluation is approved. One person each from the employer and the runner opens them where the two differ, and the runner starts it.
- Minutes: the chair company's approver approves them, never the person who issued them. Comments come as the next slice; then an open comment holds the approval.
- Transmittals: a suspended company is skipped in an automatic hand-off and gets its copy when it is reinstated. It never holds up the decision.
- Hand-over of a leaving company, makes the line of 10:50 precise: a company that still reviews a submittal it would receive decides it first, or another company receives. Open reviews are not moved.

**State on 2 January, 10:50 (it goes before the block of 10:23 and all below).**

- **Proven: 51 of 174,** unchanged. W37 rehearsed package 5 as an upgrade with data: clean, and its stories pass. That is a rehearsal and counts only once it is walked on `main`.
- **`main` `449da131`:** all 28 checks green.
- **Package 5, #818, head `8c01e1148`:** 24 checks green, the first part of the API tests and the automatic reviewer are still at work, none failed. Passed on the leader's machine on this head: the demo part of the browser suite (21), parts 1 and 2 of the database tests (but for the DXF converter file of part 1, whose Python program is not installed there); parts 3 to 5 run. It still waits for the second look of W14 at #661, asked a third time at 10:45.
- **After #818 is merged,** migrations 0129 to 0135 are fixed. #825 (W26, corrections of package 5: a repeated reset of the second factor, the signature on a review sheet, stamps) changed 0133; its column moves into a migration of its own first.
- **Approved since 10:23, for package 6 or later:** #778 (at `78afdaa49`, now `30f5b7849` with the tests asked for), #785 (`e27aa728a`), #809 (`28d1127bf`, its migration after M21-3b), #679 (`c68b4ac9a`, by W15 and W1, after #348, with the decisions below). Once its small change is in: #817 (W9, two names missing in a list of the fitness tests).
- **Sent back with the points:** #814 (W13: with two answers the client's "approved" hides the consultant's conditions), #790 (W18: a certificate renewed early stays under "ran out"; the board says "confirmed" after a serial number changed), #719 (`974f857d4`: retarget to `main`, keep only its two tests).
- **Authors who merged `main` since 10:23:** #500, #505, #506, #537, #566, #591, #602, #608, #625, #636, #638, #643, #649, #652, #659, #674, #680, #689, #691, #692, #696, #705, #717, #718, #721, #724, #748, #765, #766, #768, #770, #775, #779, #783, #786, #791, #793, #808, #810, #811.
- **Order of the meeting actions:** #500, then #692 (M23-7a), then #696 (M23-7b).
- **New:** #822 (drafts of drawing marks, W6, follow-up of #818), #823 (partial search matches, W24), #824 (cutting a 3D model open and measuring, W8), #825, #826 (connecting the phone by scanning a code, W27), #827 (widget of the weekly minutes, W9). 260 are open.
- **Reviews given out:** W15 #822, #689; W1 #825, #826; W17 #821; W19 #819; W9 #820, #795, #797, #801; W14 #661, #802, #815; W4 #786, #810; W2 #800; W13 #765; W10 #782, #605; W23 #551.
- **Found by W19 in #809, built by W18 now:** the seal of a chat message must hold the id of its conversation, otherwise a whole history could be moved into another one unseen. The hourly anchor in the audit log and the key of the worker in the Helm chart are still missing, so the nightly check verifies nothing in production yet. No installation holds messages.
- **No place:** W15. W7 has one again since 10:35.
- **Trap:** branches made before package 5 show a first load of 200.4 KB. Do not correct it again; it comes with #818.

**Decided on 2 January between 10:23 and 10:50:**

- Chat: the nightly check reads messages through the auditor login and holds the key, both only inside the worker; no text of a message reaches a log, a notice or an error.
- Hand-over of a leaving company: who owns a drawing afterwards may download its CAD file, whoever uploaded it. A company never approves a submittal it now owns: another consultant does, or the client side if there is none. The receiver may recall a review in progress of the company that left.
- Submittals with the client's approval after the consultant's: the worse of the two answers counts.
- Assistant: a few plain lists of levels may be hidden as if they were phone numbers; better too much than too little.

**State on 2 January, 10:23 (it goes before the block of 09:49 and all below).**

- **Proven: 51 of 174** (#528, `3bb7fd567`), walked on `main` `449da131d`. New with package 4: M05-3a (who answers for what) and L62-PAY-b (claim screens). An upgrade with data lost no table and no row; restoring the backup was not walked. 62 rows passed, 3 failed, 29 are not proven. Failed: M04-6b (the curve printed one date under every tick with little data; corrected in #820, W9 reviews), M11-7b (#503 follow-up, W5), and the notice that a blocker raised offline was sent (#753, in package 5).
- **`main` `449da131`:** 27 checks green, 1 waits for a machine, none failed.
- **Package 5, #818, has a new head: `8c01e1148`.** Its checks on `409e01611` found four real faults, all corrected:
  - The first load of the web app was 200.4 KB in the demo build; the limit is 200. The sentences for refusals load after the start now (`i18n/problem-sentences.ts`, `failures.json`): 192.8 KB.
  - Migration 0133 lacked the foreign key from `second_factor_reset` to `tenants`.
  - `signature_event.subject_id` was missing in the register of columns that name a person; it names a signed record.
  - CodeQL: a test helper unescaped `&amp;` first.
  - Passed locally: 2,696 web tests, the tests of the corrected files, and the three parts of the browser suite (621, before the corrections). The demo part of the browser suite and all database tests run now.
  - **Do not merge before** every check is green, those runs are read, and W14 says MERGE on #661 (`2708d8de3`).
- **The automatic reviewer raised 50 points on #818,** seven of them major. The leader read the major and the privacy ones: none shows one company the data of another, and none holds the package. They are with the workers as follow-ups: forms (W10), submittals and checks before sending (W13), notes and marks (W6), stamps and the second factor (W26), release tools and the rest (W27). Until they are merged these areas stay not proven. Known until then: a form with very long notes cannot be submitted, and the rehearsal of an upgrade does not run.
- **Trap:** before a package is pushed, also build the web app with `VITE_DEPLOYMENT_PROFILE=demo` and run `constraint-names` and `named-person-privacy`.
- **Approved since 09:49, for package 6:** #734 (at `f64728346`), #803 (at `e35a550ec`), #805 (at `08af87eb4`, after #594), #664, #776. All have moved since by merging `main`: read what changed.
- **Authors who merged `main` since 09:50:** #587, #590, #591, #594, #595, #597, #601, #602, #606, #608, #612, #614, #616, #618, #619, #620, #623, #628, #629, #632, #633, #634, #639, #640, #644, #645, #651 to #654, #656, #663, #665, #668, #670, #674, #675, #676, #682, #687, #693 to #695, #697, #698, #700 to #702, #704, #705, #709, #710, #715 to #717, #721, #724, #726, #728, #734, #747, #751, #756, #762, #767, #770, #775 to #778, #787, #795 to #798, #801, #803, #805, #806.
- **New:** #819 (comparing the prices of opened bids, W21), #820, #821 (who keeps a machine after a company left, W18). About 250 are open.
- **Follow-ups of #548 on `main`** (W14): a person who filed a document cannot correct it in one case; a refused filing can be shown as the standing.
- **No place:** W7. W5 stood at a permission prompt and was freed.

**Decided on 2 January between 09:49 and 10:23:**

- Submittals: with two reviews the first resubmission date of a round stays, also when it has passed; a second decision never replaces it (W13).
- Tender: where a weighted method was announced, technical scoring closes before the prices are opened, and who scores sees no price before that. An adjustment after the opening has a reason and never changes the opened price (W21).

**State on 2 January, 09:49 (it goes before the block of 06:21 and all below).**

- **A gap of three hours.** The leader's own session stood still from 06:30 to 09:44 UTC in the middle of a command. No handover was written and nobody handed out work, so most workers were idle from about 07:00 to 08:30 on. Nothing was lost: all their work is on GitHub. At 09:50 every worker got a list of its own (merge `main`, two or three named reviews, its next slice, then the oldest ready pull request without a verdict), so that a silent leader no longer stops them.
- **Package 4, #746, is merged:** `main` is `449da131d`, its tree equals the tested head `114fce2a4`, 29 checks green. Its 21 pull requests are closed. It ends at migration 0128. W37 walks it now; nothing of it counts as proven yet.
- **Proven: 49 of 174,** unchanged (#528, `814cdc31f`), all measured before package 4.
- **Package 5 is #818,** branch `claude/nifty-galileo-ulmd49`, head `409e01611`, 497 files, ready, migrations 0129 to 0135. It holds #557, #579, #609 (kinds of submittal, checks before sending, routing), #532 and #650 (filled-in forms, inspections of the consultant), #761 and #661 (second factor, signing any record; today variations), #637 (register of stamps), #640 (note layers), #540, #585, #641, #622 (release tools), #724, #753, #784 and the designs #521 and #580.
  - Passed locally: type checks, lint, 6,616 unit and 2,688 web tests. Running locally: the browser suite and all database tests.
  - Its first checks were cancelled at 09:49 by the leader's own clean-up script, which still spared only the branch of package 4. The script is corrected and the same runs were started again on the same head; no test had failed.
  - **Do not merge before** every check is green, those local runs are read, and the second look at #661 (W14, head `204b58b46`) says MERGE.
  - Joined by hand: the record class of a signed form, the names of the new kinds in the assistant, the registration of variations in the worker, the column type of stamps.
- **Found by W37 in a rehearsal:** signed return, resubmission, approval and rejection of a variation work with the second factor, Arabic included. A decision on a deviation cannot be signed yet (W12 builds it), and the minutes have no approval step and no PDF yet (W3 builds them for M06-3a).
- **Approved since 06:21, for package 6 or later:** #781 (at `ba648454d`) and #794 (at `109ca7a22`) by W2, #793 (at `a886b4344`, every check green at `7457e003f`) by W26, #757 (at `d4f66d086`) by W15, #755 by W20. All but #793 have moved since or have follow-ups: read what changed.
- **#787 `805a7507c` (suspend a company and reinstate it) is approved by W5 with every check green;** it goes into package 6, so that package 5 is not checked twice. One known gap, without effect on records: an upload link issued before the suspension can still put bytes into storage.
- **Ready with every check green on its own head, a last look is given out:** #551 `62254bfbe` (permits, W23).
- **Sent back:** #792 (showed another contractor that a deviation has a cost; corrected at `84a095284`, W2 looks again), #765 (four guards without a test; now `0135b48d6`, W13), #743 and #734 (tests, W20).
- **For package 6, their authors merge `main` now:** #494 and its stack, #500, #506, #523, #544, #547, #550, #553, #566, #577, #581, #594 with #668, #595, #597 with #613, #606, #616, #680, #618, #619 with the hints, #625, #348, #679, #762; and, clean already, #694, #742, #687, #747, #773, which were left out of package 5 for its size.
- **New pull requests:** #795 to #817. Among them #800 (inspection and test plans, W22), #802, #815, #816 (who has bid stays secret; opening of the sealed bids, W21), #804 (a stored pay run, W16), #806 (books of a company, W14), #808 (Arabic in scans, W24), #810 and #812 (safety observations, permit screens), #811 (subcontract terms, W30), #813 and #817 (bill of quantities, W9), #814 (approval of subcontractors and suppliers, W13). About 230 are open.
- **Counted from the list of the tester:** 49 slices proven, 30 on `main` but not fully proven (one of them failed: M11-7b), 95 not on `main` or not walked there.
- **Workers:** 29 of 30 run.
- **No place:** W7 (#628, #715, #706 and #542 wait with it).
- **Trap:** the handover branch differs from `main` in documents, so never bring `main` into it with `-s ours`: that drops the new code. Merge normally and keep the three texts of this branch.

**Decided on 2 January between 06:21 and 09:47:**

- Numbers of variations, claims for extra time and deviations are counted within their contract, as the design says: a gap in a project-wide count tells one contractor about the records of another. Numbers that exist stay (W12).
- Plant: when the company that recorded a machine leaves the project, the right to keep it goes to the company that owns it, else to the main contractor it worked for (W18).
- Payroll: a pay run is a module of its own that can be switched off; it needs the staff documents.

**State on 2 January, 06:21 (it goes before the block of 05:45 and all below).**

- **Proven: 49 of 174** (#528, `814cdc31f`). New: M04-4a (the nightly job repairs a stored curve that was changed by hand) and M09-1. The tester has a place again and prepares the walks of package 5 on a local join.
- **`main` `702fa178`:** all 33 checks green.
- **Package 4, #746, has a new head: `114fce2a4`.** On `15ba30a4f` everything was green but `test (api 2 of 5)`. Cause: GitHub's `ubuntu-latest` is Ubuntu 26.04 now, and its Tesseract 5.5 finds an Arabic line in a scan but leaves its words out, without an error. The leader reproduced it in containers: 5.5.0 on Ubuntu 26.04 and Debian trixie loses the words, 5.3.0 on Debian bookworm, which is our image, reads them. The test jobs run on `ubuntu-24.04` now, which has 5.3; no test was changed. All checks run again on the new head; merge it when every one is green.
  - W24 adds a check at start that the server really reads Arabic, and a test inside the built image, so that a newer version can never lose Arabic text unseen.
  - **Trap:** never upgrade the base image of the API beyond Debian bookworm before `recognizer.test.ts` passes on its Tesseract.
- **Approved since 05:45, for package 5 or later; an arrow means "after that one":**
  - Sign-in and phone: #761 `9388ef2c3` (now `fb6c96e0d`, one sentence in a README), #728 `9c27f4d1d`, #777 `02efd407b`.
  - Programme and reports: #747 `b05da9280`, #645 `2059f5a82`, #751 `b9d3a697b` after #704, #632 `f0b4a8e87` after #575.
  - Money: #749 `992754941`, #768 `15e41be50`, #784 `fa5800685`, #723 `d6cfe4635` after its stack.
  - Others: #664 `39f8f4052`, #776 `b410587d8`, #577 `52ff54a4e`, #505 `b2f13d208`, #724 `3c0d65efa` after #703, #710 `27fa5996a` once it holds `main` (eleven clashes, they need a second look).
  - Several moved since (#728, #747, #751, #777): read what changed before joining.
- **Sent back with the points:** #786 `aea997593` (W5: three architecture tests, seven guards without a test; now `e661edf71`), #770 `453c53c95` (W15, one test), #575 `062bd960c` (W4: a foreman cannot correct an own line after the lock when somebody else opened the report), #684 `bd0c52b8a` (W12: ordinary site texts are refused as amounts), #763 `bc7e6c256` (W11, design of reports in a client's format), #787 `65269cce1` (W1, own findings).
- **New pull requests:** #787 (suspend a company on a project and reinstate it, W1), #788 `43aa3f674` (finance roles held in a company, W14), #789 `42041400d` (design of inspection and test plans and hold points, W22), #790 `00808a452` (certificate board of plant, on #757, W18), #791 `f953a32ef` (example documents of people M11-8a, W5), #792 `39eeeda83` and #794 `109ca7a22` (deviations and claims for extra time hidden from a contractor that is not on the contract, W12), #793 `a886b4344` (the current drawing for companies that were not given the older one, W6).
- **Reviews given out:** W2 #781 `ba648454d`, #792, #794; W5 #787 once corrected; W7 #628 `feac1caa7`, #715, #706; W9 suites and walks of #699 and #734; W15 #778, #785, #757 `d4f66d086`; W16 #788, #689; W19 #791; W20 #734 `4a2ecf3f7`, #743, #755, three tests for #348; W22 #774 `c1185c1fa`, #670; W24 #783, #663, #748; W26 #765 `f988642f8`, #793; W30 #736, #759 `bdf2f4453`; W6 #769 `b73206a7d`, #771.
- **Wait for a reviewer:** #790, #782, #786, #750 `96bb86887`, #758 `daae0f232`, #760 `3d0b732ec`, #775, #716, #542, #679, and the libraries of Dependabot. 250 pull requests are open.
- **Lanes:** W22 builds the inspection and test plan (ITP-1 to ITP-4, see the pending builds); W27 closes the offline token for the built-in clients of the sign-in server; W26 runs the whole suite on signing with the second factor; W5 goes on with safety observations.
- **Trap:** two workers stood at a permission prompt for ten minutes because they deleted files by a relative path. Nobody answers prompts: interrupt such a session with a message of priority `now` and tell it to work without deleting. Every brief says so.

**Decided on 2 January between 05:45 and 06:21:**

- Suspension: it covers every part a company holds on the project; a reinstatement brings back exactly the parts it stopped.
- Hold points: only the consultant releases one in release 1, by a signature with the second factor, and never the person who asked for the inspection.
- Inductions: the latest result counts, so a later "failed" ends an earlier "passed". A topic that a company adds is visible to it and to the main contractor it works for.
- Client decisions: a sent decision keeps the id of its location, and the path is looked up when somebody reads.
- PRO cases: a note is never lost when a paper joins a live case; "cancel" ends the expiry alerts of that paper.
- Phone app: an unsent entry that can no longer be read is kept and listed, never deleted silently.
- Purchasing: a supplier has no state "conditional"; a condition is a note shown when an order is raised.
- Variations: a contractor keeps reading a mismatch it raised itself, without the decision or any money.
- Reports in a client's format: a period is a week, two weeks or a month with its day; missing fields are listed, never a dead end.
- Workers never wait for an answer with nothing to do: they take the next review or slice.

**State on 2 January, 05:45 (it goes before the block of 05:21 and all below).**

- **Proven: 47 of 174,** unchanged (#528, `eda3aae72`). The tester has had no place since 05:16.
- **`main` `702fa178`:** 32 checks green, the last one (`test`, the summary) waits for a machine, none failed.
- **Package 4, #746, head `15ba30a4f`:** 15 checks green, 10 wait for a machine, none failed. GitHub gave no machine from about 05:10 to 05:33. Merge it when every check is green. #671 moved to `ba8edef1c` since, by a merge of `main` only. 241 pull requests are open.
- **Approved since 05:21, for package 5 or later; an arrow means "after that one":**
  - Daily report: #494 (once one test is in) → #575 `062bd960c` → #632 `f0b4a8e87`.
  - Programme: #682 `55c60569f`; `platform/work-blockers/work-blockers.test.ts:5` fails the linter in a pull request below it, W28 corrects it there.
  - Phone: #728 `1b554b6c4`, #777 `2c72b0be8` (moved to `9c27f4d1d` and `02efd407b`, W22 reads the rest).
  - Others: #607 `a3fa1ae7e`, #711 `aa9de71ee`, #697 `d537909e5`, #764 `7d9af8621`, #634 `044d3c70` (moved to `924ca121b`: `main` and one small fix), #638 `31d3c0204`, #780 `1d829916c` after #776.
- **Sent back with the points:**
  - #781 `3441a4cd7` (W12): who wrote a subcontract variation can approve it when a colleague submits it.
  - #782 `3de20b30e` (W17): safety rates can set one company's cases over another company's hours and show that as final.
  - #702 `dfe45a036` (W18): text typed on one record stands in the box of the next one.
  - #667 `dd38637f8` (W23): revoking one gate stops the whole gate simulator.
  - #629 `fa5bb99df` (W27): the page says that no switch keeps the assistant off for government clients; there is one. #715 `575d6747c` (W27, design of the phone app), head now `2b5bbb93a`. #720 `b9c95d4bf` (W23, design of purchasing).
  - Tests only: #348 `6e1578f50` (W20), #494 `564320e86` (W4), #730 `e8eef776d` (W14), #766 `a8c67d92e` (W13), #779 `031009716` (W18), #718 `f42d3c8cb` and #576 `dbbe0dd2e` (W19; #576 now `88f228cd0`), #761 `b62fdbd01` (W26, now `9388ef2c3`).
- **Corrected, second look given out or due:** #770 `453c53c95` (W27), #771 `e7208c7f2` (W6), #743 `366288adf`, #755 `156f02350` and #734 `dda3ef254` (W20), #704 `0406e5d45` and #656 `bbb7edea8` (W11), #768 `15e41be50` (W28), #577 `52ff54a4e` (W16), #663 `f2d83cc40` (W24), #757 (W15), #560 `5d9ccfa58` with #639 `aeea18213`, #747 `defd7f63e` (its full run is not finished).
- **New pull requests:** #778 `78afdaa49` (more currencies and split phone numbers hidden from the assistant, W19), #779 and #780 (see above), #781 (subcontract variation submitted and decided, W12), #782 (incident costs, hours, safety figures M08-4a, W17), #783 `ef5b2b8fa` (the gate is held while a file is approved, W23), #784 `fa5800685` (error codes of failed statements in the log, W30), #785 `e27aa728a` (a contractor that is not on the contract reads nothing of a variation, W12), #786 `aea997593` (toolbox talks, inductions and the induction state, W5).
- **Other reviews given out:** W15 #778, #785; W22 #786; W24 #783; W28 #784; W30 #736 `1e859661d`, #749 `a385fec88`, #759 `f639680c4`; W16 #751 `b9d3a697b`; W6 #769; W19 #710, #748, #763, #645; W12 #660; W9 #684, #723; W1 #747.
- **Wait for a reviewer:** #776 and #664 (W7 reads them), #760, #775, #758, #670 `5bab82721`, #716, #689, #705, #505, #706, #724, #542, #679 (its whole suite runs again after #348), and the libraries of Dependabot.
- **Main came in since:** #532 `1f11b0411` (so #544, #547 and #650 can go on), #557, #579 `57f2f4c68`, #640 `6c9fa5156` (now onto `main`), #694 `2fa91980a` (the contract revisions of drawings, F-11, are built there), #612 `c49899ce5`.
- **Lanes:** W1 tests the suspension and reinstatement of a company (`claude/p4-suspend-company`); W5 talks and inductions, then the example data M11-8a; W16 the storage of pay runs (`claude/p5-payroll-run-store`, `7c8b5bfbf`); W21 keeps secret in the audit log who has bid; W27 the image updates of Dependabot.

**Decided on 2 January between 05:21 and 05:45:**

- Phone app: kept drawings lock after 7 days without a successful check and at once after a refused sign-in. Unsent work is never deleted silently.
- Purchasing: a cancelled order gives its quantity back and the requisition reopens; what a closed order did not deliver needs a new requisition. The waiver of a material check lapses when item, submittal or a larger quantity is entered. A suspended supplier is released by an approver who neither suspended nor proposed it. "Lowest price" is marked only within one currency.
- Specification: another contractor sees maker and model of an accepted equal, not the submittal behind it.
- Chat: the title of a channel refuses amounts as a message does.
- Variations: whoever wrote or changed a subcontract variation never decides on it. The register of deviations and the claims for extra time are hidden from a contractor that is not on the contract, as variations are.
- Safety figures: rates are empty and provisional while a company has no confirmed hours. The note of a medical cost stays with the company that holds it; the developer's director reads amount and category. Hours are confirmed by the HSE manager or the project manager, never by who entered them. Hours of a company without a login come from the main contractor it works for. Contractors get no project total while fewer than three companies reported.
- Weekly plan: a contractor may answer a commitment that the owner of the programme recorded for it, never remove it. Consultants and the client side change nothing of a programme but its owner.
- Inductions: the state of an induction is built together with the talks that fill it (W5).

**State on 2 January, 05:21 (it goes before the block of 04:45 and all below).**

- **Proven: 47 of 174,** unchanged (#528, `eda3aae72`).
- **`main` `702fa178`:** 31 checks green, the last one runs, none failed.
- **Package 4, #746, head `15ba30a4f`:** 12 checks green, the demo story among them, 13 wait for a machine, none failed. Merge it when every check is green. 233 pull requests are open.
- **The tester signed a variation to approval** on a local join of `main`, #761 and #661: installed from empty, from the early warning to the owner's signature with the second factor. Every refusal held. It counts only when it is on `main`. Not walked: a signed rejection or return, Arabic; variations have no screens yet.
- **Approved since 04:45, for package 5 or later:**
  - Programme: #550 `9600801c2`, #553 `e7f1fe9da`, #654 `8e1215d9c`, #665 `e103f727e`, #676 `a0b6f26f3`.
  - Money and contracts: #521 `477392377`, #742 `c4a13f11a`, #675 `3880d71c` (with `main`: `027f4eaa2`), #701 `8b60b50b` (moved to `e13a8ecd4`; clashes in `modules/registry.ts` and `request-scope.architecture.test.ts`), #735 `e36c43611`.
  - People and safety: #767 `eea721e63`, #773 `9264dc7c2` (the timekeeper's screens; it stands on package 4), #605 `9385bc033`.
  - Others: #765 `df7579333` (moved to `995573fa5`), #762 `8bb689aa8`, #728 `51d9796a3` (moved to `bc6bda120`, W22 reads the rest). #501 `391f94962` holds `main` and is ready.
- **Sent back with the points:**
  - #551 `92b4c92f4` (W17): the stop of a consultant or client ended with the permit, so a new permit got round it.
  - #560 `123004ac2` and #639 (W28): notes of skipped links are cut off after 200 others. Head of #560 now `5d9ccfa58`.
  - #770 `6a5cd2308` (W15): who may read is decided on the unsent trade. #757 `3f3af0ec2` (W18): one main contractor changes the machine of the other's subcontractor.
  - #760 `4ae07b843` (W25): the second automatic switch-off of a hint ends in an error. #771 `f5dc97130` (W24): a phrase that was found before is lost.
  - #775 `b4d653810` (W13): a linked draft hides that a submission is late. #769 `d81ab9295` (W21): a withdrawn drawing is listed as openable.
  - #577 `f5e5e9a00` (W9), to be carried into #617, #633, #643, #699. #758 `7948b1478` (W10): a long number breaks the phone width. #759 `ccaf95b09` (W23).
  - Tests only: #705 `1dc3cf3a4` (W3, goes on top of #692), #768 `0ba11cd3f` (W30).
  - Corrected, last look given out: #664 `39f8f4052` (W7), #764 `7d9af8621` (W28), #692 `41f8d2a1a` with #696 `55f6c8a14` (W8), #747 `f25a044ee` (W1), #761 `b62fdbd01` (W7).
- **Other reviews given out:** W22 #777, #774, later #681; W16 #634; W28 #697 `d537909e5`; W11 #607, #629; W2 #632 `f0b4a8e87`, #575 `062bd960c`; W7 #711, #715; W19 #710, #748, #763, #645; W20 #718, #576, #720; W12 #660; W4 #682; W9 #684, #723; W26 #348 `6e1578f50`; W24 #766. The review of #667 (W4) says FIX, its text is still to be read.
- **New pull requests:** #774 `c1185c1fa` (photos and files of material inspections, W2), #775 (submission schedule M23-5a, W13), #776 `b410587d8` (a paper sent to the PRO is a renewal unless the company says otherwise, W5), #777 `e1fa93646` (the phone's own lock, W27).
- **Wait for a reviewer:** #776, #638 `31d3c0204`, #702 `dfe45a036`, #663 `f2d83cc40`, #670 `5bab82721`, #656 `bbb7edea8` (the last three moved after an earlier review), #505, #706, #724, #542, #749, and the libraries of Dependabot.
- **Found:** `main` seems to have no screen and no route to suspend a company on a project or to reinstate it, although the modules have rules for it. W1 checks and builds it on `claude/p4-suspend-company`.
- **Main still missing:** #532 (W10 brings it in now; #544, #547 and #650 wait for it).
- **No place:** W37, the tester, since 05:16. Its next task is stored: the rows of `main` where only a refusal or Arabic is missing. W6 has a place again and brings `main` into #634, #640 and #694, then F-11.

**Decided on 2 January between 04:45 and 05:21:**

- Permits to work: a stop of a consultant or the client side stays until somebody who may lift it does so, also after the permit ended. An issued permit that has not started can be stopped too.
- Variations: a main contractor that is not on the contract reads nothing of it, not even that it exists. The developer's project director may fetch the evidence of a signature too. The owner may sign the variation of a suspended contractor and is told that it is suspended.
- Bill of quantities: the developer's project director approves a priced bill; the representative neither reads its prices nor approves it; finance reads only.
- Programme import: a skipped link needs a confirmation before the import is applied, as a lost Arabic name does. Activities that are missing from the file are listed before they are removed.
- Progress reports: tree and curve follow one rule (claimed up to the data date, as certified when sealed), and the last point of the curve equals the tree.
- Hints: a check turns itself off only when at least two people said that it was wrong.
- Actions of meetings: a check day that a check moved stays, unless somebody changed it in the new minutes.
- Submission schedule: one submittal may cover several planned rows.
- Plant: only the company that registered a machine changes it.
- Assistant: before a real model is connected, amounts written as جنيه, دينار, روبية, ر.س, "lakh", "KD" and "S.R.", and phone numbers split by line breaks, bars or commas, are hidden too (W19).

**State on 2 January, 04:45 (it goes before the block of 04:21 and all below).**

- **Proven: 47 of 174** (#528, `eda3aae72`). New since 04:21: P-HOT, P-CAT, P-GRT and M02-1. They have no screen of their own; each counts through a walked story that runs through it, named in its row. One row failed (M11-7b, W5), 41 are not proven.
- **`main` `702fa178`:** 22 checks green, 10 wait for a machine, none failed.
- **Package 4, #746, has a new head: `15ba30a4f`.** One of three browser parts failed on `5d8241936`: `site.spec.ts` still granted `project:edit`, while the button of the site settings needs `project:edit_site_settings` since #588. A fault of the test. Corrected; nothing else differs. All checks run again: 3 run, 9 wait, none failed. Merge it when every check is green.
  - On the leader's machine everything passed but for the DXF converter test, whose program is not installed there: 12,732 database tests in five parts, 2,626 web tests, the API's own tests. Of the browser tests: part 1 on this head (204), part 2 on GitHub on the head before; of part 3 only the eight site settings cases had failed, and the whole file passes now (24).
  - **Lesson for package 5:** run the browser tests before the first push, `playwright test --project=app --shard=N/3` in `apps/web`, N from 1 to 3, and the projects `demo` and `sizes`.
- **Approved since 04:21, for package 5 or later:** #653 `8f20fd604` (check that it holds `main`), #670 `d99a9067b` after #663, #736 `43ff4c63c`, #751 `3d8ed29ad` once three small tests are in.
- **Sent back with the points:**
  - #761 `7db4e6d43` (W26, second factor): nobody could skip it, but a reset that half fails leaves no audit entry, the person is not told, and the limit of five minutes has no test. W37 walked that head, signed decision included; the branch has moved to `8d8145950`, not walked.
  - #755 `57d7589d6` (W21): a closed tender takes bids again when the clock was wrong and is set back.
  - #747 `7d4bce267` (W11): a sealed report could show 27 % in the tree and 18 % in the curve. Head now `5681f2d28`.
  - #754 `b8b30afbc` (W13): words beside a value ("not yet passed") are ignored when it is compared.
  - #734 `3d96500fe` (W9): the migration does not make existing drafts private, because forced row security hides them from its `UPDATE`.
  - #663 `54d722c5f` (W3): custody stays closed for a new sample. #709 `8b05fdb7a` (W5): a merge dropped `drawing_note:create` from the PRO row; approved once it is back. #749 `b0e1527f0` (W23): no test that the newest round decides. #667 (W4's review says FIX, the text is still to be read).
- **Reviews given out:** W7 #664 `9568978aa` (second look), #768, #767; W19 #710, #748, #763, #645 `2059f5a82`; W22 #728 `dcc965bad` (second look), #765, #762; W16 #521, #742; W20 #718 `6c98bcc84`, #576, #720; W8 #692 with #696; W28 #764, #577; W2 #760 (a second automatic switch-off ends in an error), #758; W12 #660; W4 #682; W9 #684, #723; W11 #675, #701; W26 #348; W30 #757, #759; W24 #766; W15 #771; W27 #769, #770.
- **New pull requests:** #764 (wage file, W16), #765 (join PDFs, base of the print pack, W19), #766 `a8c67d92e` (baseline sets, W13), #767 `96c07bd64` (PRO case per paper, W5), #768 `0ba11cd3f` (cost codes, budget, committed cost, W30), #769 `d81ab9295` (latest drawings a person may open, W21), #770 `6a5cd2308` (follow-ups of client decisions, W15), #771 `f5dc97130` (partial search matches, W24), #772 `daf5ec512` (site stock, W10; the screens are still missing). 227 are open.
- **Wait for a reviewer:** the list of 04:21, less those given out above.
- **Hold `main` now, checked:** #501 `391f94962`, #506 `fb9194c67`, #551 `92b4c92f4`, #589 `2ec086a2f`, #606 `2fdad6f6b`, #650 `d40f086c7`, #651 `58e2c7273`, #665 `e103f727e`, #675 `027f4eaa2`, #676 `a0b6f26f3`, #692 `d98c624b3`, #696 `819842add`, #699 `15ce041da`, #722 `87527aebe`, #747 `5681f2d28`. Reported by W28 and ready for review: #550 `9600801c2`, #553 `e7f1fe9da`, #560 `123004ac2`, #639 `d2871a5b8`, #645 `2059f5a82`.
- **Found:** #761 alone does not let anybody sign a variation; only reviews of submittals are registered as signable. Signing any record is #661 (`3bf14b4fd`, W26). Nobody runs the nightly check of the chat's hash chain that ADR-0020 asks for; W18 builds it. The pages of the sign-in server follow the language of the browser, not the one chosen in the app (no worker yet).
- **No place:** W6 (drawings, F-11). Its messages are stored; send it one short message from time to time.

**Decided on 2 January between 04:21 and 04:45:**

- Proof: a slice without a screen counts only through a walked story that runs through it, named in its row.
- Hints: the stack #619, #636, #658, #760 (W25) stays. #662 is the same slice twice and is closed once W25 has taken over its permission `hint_settings`, the tests of the switches and the filter of citations.
- Tender: a company that never answered gets the same answer before and after the closing job: the deadline has passed. A closed tender never takes a bid, whatever the clock says.
- Second factor: the person is told in the app and by mail when theirs was reset. The mail address is not edited in the sign-in pages of a client.
- Comparison with the specification: words beside a passing value send the line to a person. A mandatory clause left to a person needs a reason too, and a material submittal with no offer says that nothing was compared.
- Orders: the screen says that the material approval is that of the company's submittal, not checked item by item.

**State on 2 January, 04:21 (it goes before the block of 03:47 and all below).**

- **Proven: 43 of 174** (#528, `01d15029f`). New since 03:47, by the tester's commits: chat membership and reach, direct messages, the history of signatures, the closing of a daily report. One row failed: the staff paper screens for a person with only the role `timekeeper_hr` (walked on package 4; W5 corrects it).
- **`main` `702fa178`:** 20 checks green, 12 wait for a machine, none failed.
- **Package 4, #746, has a new head: `5d8241936`.** The demo story failed on `5149ebe88`: a browser test did not choose the company on the new page for the portal. A fault of the test, not of the product; two test files are corrected, nothing else differs. All checks run again on the new head: 3 green, 4 run, 17 wait, none failed (04:21). Merge it when every check is green.
  - Database tests on the leader's machine: parts 1 to 4 of 5 passed (10,399 tests), but for the DXF converter test of part 1 as written below. Part 5 runs.
- **Trap:** a story or browser test that signs in by itself needs `pickParty` of `apps/web/story/acts.ts`. Stories in several open pull requests still lack it: acceptance, after-upgrade, paper-check, permits-api, attendance-presence, contract-parties, rfi, search, set-up, submittal variants.
- **Approved since 03:47, for package 5 or later; an arrow means "after that one":**
  - Payroll and staff: #729 `17485693c` → #732 `cedb00315` → #745 `234593b5f`; #726 `9c117e53d` → #756 `1d7501708` (walked in both languages).
  - Assistant and search: #694 `11fc52278`; #568 → #587 `e67e788ce` (now `43f2f14dd`); #737 `fd96abe68` (now `e87174acd`).
  - Drawings and submittals: #640 `22cab9381` after #449; #557 and #579 → #609 `196d5f2f8`; #739 `585ed4fab`; #740 `5c664a3a3`.
  - Tender and money: #722 `f7d77bc60`; #731 `19fe7d500`; #741 `f56166482` (now `0e65957c7`); #580 `484bf062b`.
  - Others: #624 `502de8f70`; #687 `7cdf6e62f` (now `1b9da910e`); #712 `d3e12dabd`; #753 `c4d38ce40`; #727 `70bb038e0` (design of the 3D viewer, now `1dffa30ef`).
  - Have what changed since the approved head read before joining. Moved again by 04:21: #729 `62f721abb`, #732 `66213b452`, #745 `8d63ecb17`, #756 `232fd74c0`, #566 `ab2c16b64`, #625 `b67f84fbb`, #523 `30974c6f5`, #664 `c522cc6f4`, #681 `ba3b99119`.
- **Sent back with the points:** #730 (W14), #728 (W27, phone routes without a rate limit), #752 (W8, a hostile model file can use up the worker's memory), #716 (W30, a changed date leaves no trace), #735 (W21, the web server refuses a large bill), #750 (W10), #743 (W21), #605 and #638 (W17), #692 with #696 (W1). Corrected and read again: #734 `3d96500fe` and #736 `c1044b35a` (W22).
- **Reviews given out:** W7 #761 `7db4e6d43` (second factor, read as an attacker); W2 #760, #758; W30 #757, #759; W11 #675, #701 (second look); W26 #348; W1 #749, #747, #751; W24 #754, #755; W4 #667, #682; W9 #684, #723; W3 #664; W20 #718, #576; W12 #660.
- **New pull requests:** #749 (material hold on orders), #752 (3D viewer, first slice), #754 (M23-2a), #755 (closing a tender at its deadline), #756 (PRO screens), #757 (plant register), #758 (delivery screens), #759 (receipts against an order), #760 (stop a hint, M20-4a), **#761 (second factor, P-MFA)**, #762 (redaction, after #587, no reviewer), #763 (report in a government client's format, design).
- **Wait for a reviewer:** #762, #763, #710, #709, #748, #577, #521, #560, #639, #720, #505, #607, #629, #632, #575, #634, #681, #705, #706, #711, #715, #724, #542, #654, #665, #676, and the libraries of Dependabot.
- **Authors who merged `main` since 03:47:** #501, #537, #540, #542, #550, #553, #566, #568, #585, #595, #597, #598, #601, #607, #613, #622, #625, #627, #628, #641, #645, #653, #656, #660, #662, #665, #670, #672, #676, #682, #695, #706, #720. Check that each really holds it.
- **Lanes:** W16 the wage file; W11 M04-8; W22 the second check of an approved material (#681); W5 the corrections of the PRO cases; W19 the print pack as one file; W13 `main` into #557, #579, #609, #691 and #721, for which #710 waits.
- **No place:** W6 (drawings). Its messages are stored in its session.

**Decided on 2 January between 03:47 and 04:21:**

- Tender: a drawing is not marked "issued for tender" when its current published revision is issued for construction. It may follow an earlier tender revision, or a P revision never issued for construction. Shop and as-built drawings are never marked. The print says "ISSUED FOR TENDER - NOT FOR CONSTRUCTION". A pass/fail criterion has the weight 0, so the scored ones add up to 100. Inviting or removing a company changes the version of the tender.
- Tender: who has bid is secret until the opening. Audit rows of private records get an owner company and a row policy of their own. Needed before a tender is opened to real bidders (slice of W21).
- PRO cases: a case opened from a paper is a renewal and completes only when every named paper has its renewal from HR. HR may take a paper off with a reason, or choose another action; "other" needs a note (#709, #726).
- Fines: an eligible developer that hosts the project always gets the amount in a hand-over, and so does the named receiver when it is an active main contractor that is not barred. Consultants and the PMC never do (#730).
- Specifications: a baseline set shows code and sheet number to the whole project, never the file.
- 3D model: only the company that uploaded the IFC file may download the original.
- Subcontract variations: the title may hold an amount, because both readers are parties. A draft never moves to a company outside the subcontract.
- Budget: committed cost counts every contract on which the company is the employer.
- Transmittals: a consultant who answered once holds records, so removing it waits for a hand-over; `transmittal` joins the record types that move (#542, W20).
- Material inspections: the approval checks again that the named material is still approved.
- Search: records with every word come first, then partial ones up to the limit, marked as partial.

**State on 2 January, 03:47 (it goes before the block of 03:35 and all below).**

- **Proven: 39 of 174** (#528, `64b090e6d`). New with package 3 on `main`: L62-PAY-a, M07-7a and P-DOC2. The tester walked the head of package 3, and `main` has exactly the same content. The other parts of package 3 each lack something, named in the list.
- **Package 4 is #746,** head `5149ebe88`, open and ready. Its checks wait for machines behind those of `main` `702fa178`, which run too. No failure on either. Merge it when every check is green; no push to its branch before that. CodeRabbit skipped it (651 files, its limit is 500).
  - The tester walked its code (`03a0113c5`) from an upgrade with data and from empty; it held up. One fault, outside the merge: a person with only the role `timekeeper_hr` gets "could not be loaded" on the staff paper screens. W5 corrects it in a pull request of its own.
  - Not walked: the signed decision of the owner on a deviation (needs P-MFA), minutes for a company with two places (#671), authority documents (an installation has no rule pack yet).
  - Database tests on the leader's machine: part 1 of 5 passed (2,699 tests) but for the DXF converter test, whose Python program is not installed there; the package does not change it. Parts 2 to 5 run.
- **After #746 is merged:** close its 21 pull requests with a comment, merge `main` into `claude/leader-handover`, tell the workers, let W37 confirm it, and build package 5 with fewer than 500 files. Next free migration number: 0129.
- **Approved since 03:35, for package 5 or later:** #612 `cfc92eea2` with #623 `b5439da22`, #653 `c93cf9a84`, then #670 `ae80644b7` after #663; #650 `6cdfdfa44` after #532; #686 (read at `5ea69edd8`, moved to `9c853d7e1`) after #613 and #542; #582 `5eab8376`; #567 once it holds `main`.
- **Sent back with the points:** #551 (W17, a stop can be got round), #663 (W3, two tests), #733 (W13, text lost while saving), #742 and #738 (W14, company accounts).
- **Second looks given out:** W1 #729 `17485693c`, #732 `cedb00315`, #745 `234593b5f`; W7 #624 `502de8f70`, after #736 and #743. W20 #718 and #576, W11 #587 and #730 (all four were W6's).
- **New, no reviewer yet:** #747 (progress reports, W11, its suite runs), #748 (search test), #749 (material hold, W23), #750 (delivery log, W10), #751 (visitors in the daily report, W4), #728 (phone shell, ready), #709, #720 (`c45cda1bb`).
- **Authors who already merged `main`:** #599 `992e0b0df`, #602 `c460be5d6`, #608 `f691a1467`, #589 `2ec086a2f`, #577 `f5e5e9a00`, #668 `13eab8bab`, #590 `818efdbe5`, #560 `5a3231789`, #639 `91d3234cb`. Have what changed since the approval read before joining them.
- **No place:** W6 (drawings). Its next work: the contract revisions of drawings (F-11).
- **Open technical point:** ADR-0017 wants every signed document as PDF/A. The review sheet is, the stamped file is not. To be decided by the leader.

**Decided on 2 January between 03:35 and 03:47:**

- Staff documents: whoever may see document types may read the list of jobs, names only.
- Permits to work: while a stop of a consultant or of the client side stands, no permit of the same type becomes active in an overlapping place, whoever holds it, and no acknowledgement gets round that (#551).
- Drawings: "Latest drawings" on Home and on the project page lists only drawings with a revision the reader may open. The register stays visible to the whole project. A file name becomes a title only after the person has seen and confirmed it (W21).
- Company accounts: every permission on the books needs the reader's own company; consultants get a finance role too; an entry is unique per source and event; a draft made from a document has locked figures (#738, #742).

**State on 2 January, 03:35 (it goes before the block of 03:25 and all below).**

- **Package 3, #655, is merged:** `main` is `702fa178`, its content is exactly the head that was tested, and it ends at migration 0119. Its pull requests are closed. #600 and #573 stay open: each holds one later commit (`50ad03a17`, `7f39ff214`) that is not on `main`. Nothing of it counts as proven before W37 has confirmed it on `main` (L-107).
- **Package 4** (`claude/p4-package-4`) stands on that `main` and gets its pull request now. The second look at #584 says MERGE (`25f7028b0`, the head it holds). Its database tests run on the leader's machine.
- **Every author merges `main` now.** First those whose branches clashed: #599, #602, #500, #506, #594, #668, #557, #589, #660.
- **Reviews that came in:** MERGE: #494 `5f177cee7`, #693 `e51fd3173`, #646 `3ed85932`, #584. FIX, tests only: #656, #704 (W4), #590 (W14), #624 (W16). FIX: #729, #732 (payroll, W16: wrong pay in months that do not have 30 days), #716 (W25, one gap in the audit).
- **Reviews given out:** W12 #734; W1 #742, #738, #733; W7 #736, #743; W27 #726, #712; a local agent #722, #731. #662 belongs to W8, not to W25.

**Decided on 2 January between 03:25 and 03:35:**

- Payroll: a part month counts paid days over the actual days of that month; no paid day gives nothing, every day paid gives the full wage. To be confirmed by a professional (#729, #732).
- Company accounts: the client's finance may type what it owes into its own books. The product never fills in, compares or hints at the contractor's claim amount there (L-062). One tax registration per company in the first release (#738).
- Subcontract records: the number is unique within its contract and never changes; the reference of the contract stands beside it wherever the record is named (#741).
- Handover package: the items of an enabling or other contractor go into the package of the main contractor it works for; one that works directly for the client issues its own (#686).

**State on 2 January, 03:25 (it goes before the blocks of 03:10, 02:45, 01:40 and 00:45 below).** Nothing was merged since 22:41.

- **Package 3, #655,** at `571ba342a`: all five parts of the API tests passed and no check has failed. Left: `lint` and `images` (both running) and the summary `test`. Green on all three means merge.
- **Package 4,** `claude/p4-package-4`, head `03a0113c5`. Passed: type checks, lint of the changed files, 2,626 web tests, the API's own tests (5,667; 126 of them failed first because the leader's machine lacked Node 26 and the scan reader, and passed with both), 134 migration tests. Running: all database tests in five parts. Not run: browser tests, CI. W37 walks it. It still waits for the second look at #584 (W25).
- **Trap:** the tests of `platform/documents` need Node 26, `qpdf`, `tesseract-ocr` with `-eng` and `-ara`, and `poppler-utils`. Without them more than a hundred tests fail and say nothing about the code.
- **Approved or confirmed since 03:10, for package 5 or later:**
  - Chat and client decisions: #595 `b85e1eaed`, #566 `381344320`, #625 `2413a3b6f`.
  - Attendance: #616 `9532d6d57` → #680 `844e48494`; #699 `3d0f396c3` after #643 and #545.
  - Authorities: #673 `82c2b7a35` (its head moved since), #677 `50e072c24`.
  - Stamps: #637 `3bfdf5b7d` → #717 `18a9f0dcb`.
  - Operation, mail, bills: #540 `cb16f5692`, #622 `45bde7d79`, #672 `52d6027e6`, #581 `2b3407722`, #695 `b845077dd`, #618 `04ed9786c` after #547.
- **Sent back with the points:** #651 (chat screens, also too plain), #659 (W15), #721 (W13), #636 with #619 and #662 (the switches of the hints, W25).
- **Reviews given out:** W22 #612, #653, #663, #670 with #623; W24 #580, #605, #638; W16 #650, #686; W3 #664; W1 #729, #732; W4 #667, #682. Local agents: #494, #656, #704, #693; #735, #737, #739, #740. All others as in the block of 03:10.
- **Wait for a reviewer:** #734 (bill of quantities, second part), #736 (purchasing), #738 (design of the company accounts), #676 (`af63738a2`, what changed), #722, #724, #726, #727, #730, #731, #733, and the older ones of the list of 02:45 that nobody took.
- **No place:** W6. Its reviews (#587, #576, #718) are stored in its session.

**Decided on 2 January between 03:10 and 03:25:**

- Purchasing, replaces the line of 03:10: whoever may approve the orders of a company also approves its suppliers, never a supplier that person proposed. The role named before exists only on the developer's side. Until orders are held back for materials that are not approved, the order says "material approval not checked" (#720, #736).
- Client decisions: while a decision is returned, the companies that hold a copy go on reading the version last sent.
- Material samples: a later rejection ends an approval, until then the earlier approval counts. A replacement for fewer places leaves both current, and the register names the places of each.
- Chat: an unsent text stays with its conversation until the person sends it or signs out.

**State on 2 January, 03:10 (it goes before the blocks of 02:45, 01:40 and 00:45 below).** Nothing was merged since 22:41.

- **Package 3, #655,** at `571ba342a`: no check has failed; `test (api 3 of 5)`, `lint` and `images` are left. When `test` and the other seven required checks are green: merge, then the steps of "After it is merged" below.
- **Package 4** is joined on `claude/p4-package-4`, head `03a0113c5`, on top of package 3. It is full (646 files against package 3). It has no pull request yet; open it once #655 is merged and `main` is joined into it.
  - It holds #671, #588, #703, #630, #666, #678, #503, #556, #631, #536, #563, #574, #690, #596, #635, #568, #562, #586, #548, #688, and with #688 also #584. **#584 had only a first review, which said FIX:** W25 looks again, and package 4 is not merged before that says MERGE.
  - Its migrations are 0120 to 0128; the next free number is **0129**.
  - Passed on it: the type checks of web and API, lint of the changed files (0 errors), 134 migration tests, 235 tests of the rules. Running: the full web tests and the API's own tests. Not run: the other database tests, browser tests, CI. W37 walks it.
  - **Trap:** joining by "keep both sides" doubled one list of document jobs and one list of record types. Both are corrected. After a join, look for doubled names in every registration list, and read the exit code of the type check itself.
- **Package 5.** These clash with package 3 or 4, so their authors merge `main` after #655: #599 (W2), #602 (W1), #500 and #506 (W3), #594 with #668 (W25), #557 (W13), #589 (W22), #660 (W12). Every other pull request that the list below names as approved goes there too.
- **Changed since 02:45:** #550 lost its approval (a large first import runs into the time limit; the indexes of its draft change), #560 and #639 need corrections, #645 (`a4ec6581a`) is approved after them: all W28. Corrections also went to #523 (W8) and #720 (W23).
- **New pull requests, no reviewer yet:** #722, #723, #724, #726, #727, #728 (phone shell), #729 and #732 (payroll), #730 (amount of a fine in the hand-over), #731 (subcontract variations), #733 (screens of specified requirements).
- **Reviews given out:** W1 #625, #659; W2 #551, #567, #582; W6 #587, #576, #718 (waits for a place); W7 #590, #624; W9 #684, #723; W15 #721, #695; W19 #694, #640, #609; W25 #584; W27 #646 (#615 passed). Local agents: #494, #656, #704, #693; #595, #651; what changed on nine others.
- **W11 has a place again** since 03:05 and works on M04-7a. W6 lost its place; its next task is stored in its session.

**Decided on 2 January between 02:45 and 03:10:**

- Handover package: each main contractor issues its own. A re-issue replaces only the earlier one of its own company (#686).
- Purchasing: the procurement officer proposes a supplier, the project director approves it. The accountant who records invoices may read the prices of the own company's orders they are matched with (#720).
- Programme files: for XML an activity is recognised by code and name together, and export keeps the numbers of the file. What cannot be matched is listed in full before anything is dropped, never guessed (#560, #639).
- Subcontract variations: numbers come from a counter private to the contract, in the platform's numbering, which only the parties of the contract can read. The counter of the project stays for all other records (#731).

**State on 2 January, 02:45 (it goes before the blocks of 01:40 and 00:45 below).** Nothing was merged since 22:41.

- **Package 3, #655,** is at `571ba342a`. GitHub gave the repository no machine from 01:37 to about 02:06, so its four runs were started again once (no second time). At 02:44 17 checks had passed, 8 were waiting, none had failed. Do not push to its branch while they run: that starts them all again.
- **Where the newest handover is:** on the branch `claude/leader-handover` (L-109, #725), pushed every 30 minutes. It joins `main` with the next package.
- **After it is merged:** close the 24 pull requests it holds with a comment, restart the branch from `main`, tell all workers to merge `main`, let W37 confirm it (it walks this head already), then build package 4 with fewer than 500 files.
- **Approved for package 4, with the approved head; an arrow means "after that one":**
  - Programme and progress: #671 `37926692` → #689; #536 at `c56dad99` only, #563 `9acac7c3` → #574 `a308cb4d1` → #690 `dc92bae65`; #550 `7a3fea51`; #645 → #654 `0e19a5267`; #665 → #676 `256d7e8e2`.
  - Assistant, search, hints: #568 `ef5efd87`; #631 `0b9cedcfb` → #596 `4b6e7f249` → #635 `8f9de22e6`; #619 `cc34be3bc`; #636 → #658 `4f66ee340`.
  - Companies, set-up, operation: #562 `6c3f5902` → #586 `1e8efc96a`; #588 `71a729c7b`; #703 `4e036afee`; #630 `d4b987cd1`; #628 `76ee29b46`; #622; #540 → #585, #641 `4f7322d73` → #706 `ea202446d`.
  - Documents, signatures: #557 `d8186c40`; #579 `b291e4d57`; #609 → #691 `e4f16d224`; #570 `9e5d77a52`; #661 → #685 `0605023d3`; #666 `dccb65ed6`, #678 `d9cae5ae6` → #698 `6a0d98276`; #594 `d5b7950a` → #668 `9d034de0`; #694 `a86f16c79` (its suites and a walk are missing); #581.
  - Authorities, client decisions, handover: #548 `e16ec008`; #673 `a95bbad2e`, #677; #590 → #614 `78ee8b345`; #566 → #591 `c511ea5d`; #674 `4dc6410eb`; #597 `30f78dcd3` only together with #613 `c11fa56ce`.
  - Quality, samples, site: #599 `2ccab835c`; #602 `0623e2aa0` → #608 `763ea617b`; #612 after #557, then #653 (not without the screens #623); #500 `cd0f7feca` and #506 at `7483aad5b` only.
  - People: #503 `7288a5e9` → #556 `9826eee6` → #601 `3cbcb606`, #709 `7383a7acc`; #545 → #606 `5c6072dcd` → #616 → #680.
  - Money: #688 `222398477` → #660 `f8484bbbc`; #611 `c1e53dfb5` → #626 `0d5d58a1c`; #598 after #565; #589 `e3ab163a3`; #618 after its stack.
  - Two commits that came after package 3 took their branch: `7f39ff214` (`claude/p4-chat-messages`) and `50ad03a17` (`claude/p4-rfi-suspended-answer`).
  - Several heads moved since: compare before joining, and have what changed read.
- **Need corrections, points sent to the worker:** #547, #553, #640, #650, #661 (tests), #663, #664, #669 (tests), #670, #675, #679, #684, #686, #701. The worst: #675 (expiry warnings of bonds can silently never be sent), #664 (a file the virus scan refused is still sent), #686 (a drawing is listed to the developer with a wrong revision).
- **In review:** local agents: #494, #656, #704, #693; #645, #639, #560; #595, #651; what changed on #540, #622, #672, #677, #616, #680, #581, #566, #618. Workers: W1 #523, #720; W2 #567, #582, #551; W5 #687; W8 #692 with #696; W16 #713, #697, #702; W20 #708, #707, #521; W22 #637 with #717; W24 #619, #636, #662, #699; W25 #716.
- **Wait for a reviewer:** #580, #505, #348, #577, #576, #587, #590, #605, #607, #609, #615, #623, #624, #625, #629, #632, #634, #638, #646, #649, #659, #665, #667, #682, #695, #705, #711, #721, and the libraries of Dependabot.
- **Lanes that moved,** because W31 to W36 never got a place (all six are archived, nothing was lost): W27 the phone app (#715), W16 workforce and payroll, W23 purchasing and stock (#720), W18 plant and cranes, W8 the 3D viewer, W14 company accounts, W10 deliveries (L61-DELIV) and M23-8. Each finishes the corrections of its old lane first. Only W11 (`session_01VEtrwmmde3Zd5wzv8kV2bJ`, programme) has no place: send it one short message from time to time.
- **Still not provable:** every decision that needs a signature with a second factor, until P-MFA (W26) is in.

**Decided on 2 January between 01:40 and 02:45:**

- Assistant: in a text that names a currency every figure with a thousands separator or four and more digits is hidden. No real model is connected before the removal of personal data has had its own security review.
- Companies: a suspended company cannot take roles away. A person who has not signed in yet may be given a role in advance.
- Attendance: an "out" may be typed after the assignment ended, when an arrival is open (#680).
- Photos from a phone go through with the position removed (#668).
- Fines and fees: after a takeover the new host contractor reads amount and notice. Writing an amount needs the version last read (If-Match), for charges too. A fine amount never blocks the removal of a company, it moves with the hand-over. Seats limited to a trade or place may write visits and penalties (#649, #677).
- Submittals: the server accepts only a subcontractor that the submitting company appointed (#708).
- Revoking a signature: the administrator of an installation has no such right. Until kinds of review exist, the design manager or the resident engineer moves the dates of the own company's step (#570).
- Weekly plan: answers close 14 days after the week, the audit keeps the earlier answer. Subcontractors are not named to the client and the consultants (#676).
- Commercial terms: the project director of the developer reads the amounts, as they read the contract value today (#701).
- Delegation: while a question is open another candidate may decide, which closes the question (#523).
- Material samples: every active company of the project reads the register of approved materials; a suspended one reads only. The submitting contractor records custody when its subcontractor has no login (#663).
- Checklists: a failed line needs a comment (#547).
- Documents for the PRO: health papers stay with HR; a renewal completes once HR submitted the new document; only HR or the timekeeper cancels; a case one PRO started is hidden from the others (#709).
- Actions of meetings: another company or checker means a new action with a new number; accepted work is never rewritten; only the three companies of an action see its earlier wording (#692).
- Permits: one with site readings does not move to another place, a new one is raised (#551).
- Variations: one person never takes both the assessment and the owner step (#661).
- Hints: the switches have a permission of their own, `hint_settings` (#662).

**State on 2 January, 01:40 (it goes before the block of 00:45 below).** 180 pull requests are open. Nothing was merged since 22:41.

- **Package 3, #655,** holds #683 too now (a draft runs only the cheap checks). Its full run on `6e2a59a9` had two failures, both of the machines and not of the code: the linter of the API ran out of memory (it has 8 GB now, the type check too), and the first part of the API tests reached its limit of 20 minutes with 233 of 294 files passed and none failed. The API tests run in five parts now, not three. Everything else passed.
- **Approved since 00:45, for package 4,** in this order where one stands on another: #562 then #586; #588; #563 then #574; #566 then #591; #597 together with #613; #589, #666, #677, #678, #619, #581, #630, #557; #606, #616, #680; #494, #656, #575, #632 (#494 and #656 in one package, the hash of the report depends on it); #500 and #506 (only at `7483aad5b`); #598; #618 after its stack; #641 and #585 after #540; #658 after #636. #694 needs its suites and a walk.
- **Need corrections, points sent:** #494 (again), #553, #570, #590, #609, #624, #625, #636, #638, #659, #665, #673, #682, #684, #685, #695. Blocking on #609: with a routing rule the second of two reviews ends in an error.
- **In review by local agents:** #685, #570, #698; #602, #608, #587; #701, #703, #523; #612, #653, #663, #670. The others are with the workers.
- **New slice P-MFA:** the second factor at sign-in. Decisions that need a signature (variations, the handover certificate) ask for it, and no installation can give it yet. W26, `claude/p4-second-factor`.
- **Found by the tester, F-12:** no screen sets the subcontractor of a submittal. W13 has written it.

**Decided on 2 January between 00:45 and 01:40:**

- Material samples: the storekeeper, the QA/QC engineer and the QA/QC manager may pick an approved material through a narrow permission of its own. A later rejection ends the approval of a material.
- Snags: the company that logged one may correct it while it is open. After a failed check any company that may assign on that place assigns again.
- Claims for extra time: the resident engineer and the client's finance may read them.
- Search: the text of older files is added by a job that can be stopped; numbers in spreadsheets stay out.
- Memberships: every role ends with a membership, in the database too; only the one row that shows there has been a first administrator stays (#703).
- Chat: a suspended company goes on reading its channels and writes nothing. A person who moves to another company gets a new seat, which reads only from joining. Amounts are refused wherever a contractor and somebody of the client side or a consultant can both read, in channels and direct messages too (#697).
- Assistant: amounts are masked like names before an outside model sees a question; a repeated call to the model counts as two. The label of a hint shows only inside the company that took it over. The switch that turns hints off works within 30 seconds without a restart, and the administrators are told when a check turns itself off.
- Progress page: countdown, alerts and the work tree, without weights.
- Daily report: "not reporting" is allowed on a section that was not submitted; its lines stay out of what is sent and sealed. Equipment lines need no discipline. A section "no activity" holds no lines.
- Revoking a signature: one person for a submittal, two for variations and everything with an amount; the database refuses anything else (#685).
- Blockers: the project director of the developer clears those of the own company.
- Staff papers: the check compares the last four characters with the scan by local code, never by AI, and is called an automatic check. The worker process gets no key (#693).
- Client decisions: an approval needs a signature; without one it reads "answered, waiting for the signature".
- Visits of an authority: an active main contractor takes over when the host left; the latest event beats an earlier waiver.
- Programme: the register of blockers is optional for it (an installation may switch it off).
- Handover: after the certificate an attestation cannot be revoked. The resident engineer recommends, or the lead design manager only where there is no supervision consultant.
- Emergency contacts: one A3 sheet, every number that was not checked is marked, names are printed only by a switch that is off.
- Drawings: one issued for construction without its C01 is never shown or printed as cleared for construction.
- Import of the structure: a whole number is accepted as a name, never as a code; dates and decimals are refused with the cell named (#505).
- Bill of quantities: the approval runs on the bill and names the revision (#695).

**State on 2 January, 00:45 (it replaces older lines of the table above).** 168 pull requests are open, 23 of them held by package 3.

- **Package 3, #655,** is at `6e2a59a9`; its checks run. The first full run on `29ebb675` found three things, all corrected: the licence check refused `jszip` (offered under MIT or GPL, we take it under MIT); four browser tests whose fake server gave older answers; and on `main` a test of the planned curves that passed five seconds on a busy machine, so the `test` check of `main` is red until #655 is merged.
- **Approved for package 4:** #683 first (a draft runs one cheap job instead of sixteen), #671, #568, #562, #588, #591 (after #566), and #536 at `c56dad99`, not at the head reviewed before. Also two small commits that came after package 3 took their branch: `7f39ff214` of `claude/p4-chat-messages` (#573) and `50ad03a17` of `claude/p4-rfi-suspended-answer` (#600). #532 joins once three small points are in (files of a draft hidden in row security, a test, a rollback note).
- **Need corrections, points sent to their workers:** #544 (only 500 places are offered; starting a form hangs without a signal), #567, #570, #582, #639, #645, #348 (four guards without a test).
- **Corrected, wait for a second look:** #540, #553, #579, #581, #590, #606, #616, #623, #630, #641, #666, #672, #521, #523.
- **In review by local agents:** #500 and #506, #595 and #587, #622 and #505, #597 and #624.
- **In review by workers:** #586 and #656 (W10); #681 and #618 (W2, after its own #501); #547 and #674 (W5); #678 and #542 (W1); #673 and #677 (W23); #494, #575 and #632 (W20); #599, #602 and #608 (W6); #503, #556, #537, #601 and #589 (W8); #607, #596, #598, #612, #615 and #611 (W19); #574 and #684 (W7); #685 and #682 (W21); #557 and #680 (W17). The verdict is the last text of that session.
- **Wait for a reviewer:** #580, #628, #629, #658 to #665, #667 to #670, #675, #676, #679, #687, #688, #689.
- **Lanes:** W1 M23-7a and M23-7b (on #500); W4 has no place, its next work is the rest of the daily report (visitors, notes, blocker links, gap alerts, export), then M06-7a and M06-8b; W5 the PRO cases of staff documents; W6 the contract revisions of drawings (F-11); W7 M15-5a (#686); W9 the bill of quantities; W10 M08-5a; W23 the labour counts of L61-WIDGET; W26 M03-7a (#685).
- CodeRabbit reads at most 500 files and skipped #655: keep a package below that.

**Decided on 2 January between 00:00 and 00:25:**

- Drawings (F-11): an "issued for construction" drawing counts C01, C02 from its first revision. Another design drawing turns contract by one action, "issue for construction", taken by a consultant who may publish it, and never goes back. Shop and as-built drawings stay in the P series. Codes that exist never change (W6).
- Code on a printed drawing: a scan is decided exactly as the register decides (#582).
- Mail and the bell are separate channels: muting one never mutes the other (#581).
- Who is on site: no limit in days. A person without a recorded exit stays on the emergency list, in a group of its own, until an exit is recorded (#680).
- Hand-over of a leaving company: claims, and every other record tied to a contract, move only to a party of that contract; the host sees how many stay (#348).
- Filled-in forms: a file added to a draft is hidden from other companies in row security, and shared when the form is submitted (#532).
- Correspondence: an instruction is not closed before the contractor stated its effect on cost and time (#567).

**What W37 has shown on `main` so far** (#528, `docs/testing/proof-of-main.md`, on an installation set up as a client's): a submittal from creation to approval with signatures, a request for information, a blocker to its end, a series of meetings, an infected file refused, the money walls of contracts, and the screens as nine people in both languages. Every row still counts as **not proven** until its refusals and both languages are walked as well.

**Points open on #521** (head `964a36af`): only employer and contractor may read a rate (`con_money_side`, and exclude both price permissions for PMC and cost consultant); the finance role of the developer reads prices, not the representative; a subcontract bill gives the client and the consultants no grant, step or notice; the priced source file and its import are private; `currency` moves to the price tables and money is named `*_minor`; the amount and the input columns for each kind, lump sums included; the consultant's reading is checked in BOQ-2. The package on `claude/p5-boq-structure` has four open security points: do not ship it.

**GitHub's machines are the bottleneck.** Since #520 drafts skip the browser, story and CodeQL checks, once their branch holds the new `main`. Until then the leader cancels queued browser, story and CodeQL runs of drafts, and runs on heads that a review sent back. Before a merge all of them run in full on the head that is merged.

### Open pull requests of Dependabot

The other open pull requests stand in the table of reviews above. Older ones carry "Handover (closing)" at their top.

| PR | What it is | What is left |
| --- | --- | --- |
| #510, #603 | New versions of the container images | With W27. The pins in the compose files, the Helm chart, `render.yaml` and the Dockerfiles move together (`scripts/check_image_pins.py`) |
| #515 to #518, #593, #604 | Libraries of the API, the web and the demo documents | Nobody yet; W27 after the three above |
| #511, #513 | Two libraries of the DXF converter | With W27. Run the converter tests with the new versions installed |

Dependabot opens such pull requests by itself after a merge and may renumber them: look at the live list.

### Order of the migration numbers

Main ends at **0135** (#818); the next free number is **0136**. A numbered migration is named after its slice (`0058_m02_4a`), because its tests look it up by that name.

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
6. Set up the reminders again: the handover every 30 minutes (L-067, L-069, L-108). They belonged to the session that closed.
7. Before pushing, run `make check`.
