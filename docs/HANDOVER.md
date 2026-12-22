# Handover

**Last updated:** 2026-12-22, 17:10 UTC. The leader is `session_01VEtrwmD8H1mTM4H1yxdRJH`. It audited the whole repository, and **batch A**, the ten fix sessions that followed (L-058), is complete and merged. The next round is running: see Active work. Everything you need is in the repository: this page, `docs/LEDGER.md` (L-001 to L-065), `docs/design/RULINGS.md` (§1 to §22), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

### The product

- **What it is.** "MubinFlow - Project Management" (L-051): a UAE construction project-management platform, meant to be the only tool a site needs. Each client gets its own copy and its own installation (L-059).
- **Parties.** The host is the investor or developer, or a consultant. Every other party is a guest organisation inside the host's tenant (L-043, L-045). Construction only: no real-estate sales, no escrow (L-055). Scope ends at handover (L-042, L-049).
- **Where to start.** Read `docs/product/VISION.md`, then the whole ledger.

### The owner never wants to repeat an answer (L-056)

- Read `docs/LEDGER.md` end to end before asking the owner anything. Ask only business questions the ledger does not answer, in plain words, with options and a recommendation.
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
- The leader decides every technical question and merges green, reviewed PRs without asking (L-001, L-005, L-007).
- Plain language when talking to the owner.

### Phases (`docs/ROADMAP.md`)

- Phase 0 is done.
- Phase 1 (R1 scope) is signed off (L-052) and closing: all coverage gaps are designed, and only the seed (`NO_DEMO`) gaps remain. See `docs/product/r1-coverage.md`.
- Phases 2 and 3 (architecture, platform core) are mostly on main.
- Phases 4 and 5 (the R1 module build) started with wave 0 and wave 1 of `docs/product/r1-build-plan.md`.

### On main (as of the merge of #228)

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
- **Code: background services** (#249, replaces #208): the event relay and the worker ship as images, in Helm and compose, and the process's own passwords never reach a log line. Runbook: `docs/runbooks/background-processes.md`.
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
- **Code: step-up** (#291): a person signs in again before a sensitive step, and the evidence goes to the audit chain. The dialog on the web is #294.
- **Code: the step reviewer's grant and the parts of a shared record** (#268, migration 0037).
- **Code: blocker life cycle, discipline and notices** (#286, migration 0038).
- **Code: the site roster and its routes** (#266, migrations 0039 and 0040), with a headcount that names nobody. #296 corrects which counts may be shown.
- **Code: meetings and invitations** (#281, migration 0041), without screens.
- **Code: the contract register** (#228, migration 0042). Its routes are #293, and there are no screens yet.
- **Design: people screens** (#259): My Work, staff documents and attendance, `docs/design/people-web.md`.
- **Design: site screens** (#221, #239): daily report, inspections, NCR, site registers and the offline conflict screen, with mock-ups.
- **Demo seed** wave 2 so far: responsibilities and emergency contacts (#231), stamps and transmittals (#236), specification sections and the delivery log (#242), the calendar records (#276).
- **Demo seed** wave 1 (#144), record-only companies and a checked script of the 17 stories (#219).

### CI

- Eight required checks on `main`: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build`. The ruleset already requires all eight.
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
- Messages to remote sessions can be lost. Confirm a brief arrived with `list_events` (kinds user and result), and resend it marked as a resend.
- A CI rerun reuses the old merge ref. After main moves, the PR must merge main and push.
- The governance check keeps ADR numbers contiguous.
- Cloud containers have no Docker, so Testcontainers tests run only in CI. `turbo` cannot spawn, so run package checks one package at a time.
- Migrations are numbered in merge order, and the journal `when` must strictly increase (RULINGS §7). Main ends at **0042**. A PR keeps its migration in `apps/api/drizzle/drafts/` and gets its number at the merge with `scripts/renumber_migrations`.

### Sessions from the old account (assume unreachable)

- The old leader's "Leader sweep" scheduled task is spent and disabled, so the old account no longer acts as leader. Its last actions are recorded in each PR's description and in this table.

- The old account's worker sessions are titled "P1 ·", "P3 ·" and "P4 ·", tagged `project.management`.
- They were told to push their fix round, mark their PR ready on green, and stop. Their PR descriptions record their decisions.
- If a PR's branch shows no new commit for 30 minutes after its listed fix items, treat its worker as gone. Then dispatch your own worker on the same branch: fetch, apply the fix items in the table below, and push.

## Assessment

### Risks

- **Scope.** R1 alone is about 140 module slices over six waves. The demo must be perfect (L-052). None of the 17 demo stories is clickable end to end yet. Document control is the critical path: six slices in a row, with signatures and the engine beside it.
- **Review is the bottleneck.** Workers finish faster than reviews clear. Run reviews in parallel, one Sonnet agent per PR.
- **Company isolation.** Clients are separated by having their own installations (L-059). The companies inside one installation are separated only by RLS, party scope and the fitness tests. Treat any RLS or definer finding as blocking.
- **Many client copies (L-059).** Each fix must reach every client copy. Copies that drift from the master make upgrades slow and risky. RULINGS §13 sets the rules, and the release and upgrade procedure must exist before the first client copy is made.
- **Government clients (L-030).** GOV-01 to GOV-25 in `docs/security/government-compliance.md` are unverified until the owner's local session reports (Recommendation 4). Government tenants keep AI features off until GOV-12 and GOV-21 are verified (RULINGS §8).
- **Rule packs.** The payroll, WPS, VAT and corporate-tax rule packs need professional review before go-live (ADR-0006).
- **Counsel questions.** PDPL erasure against the 10-year audit log, and the staff-document count threshold.
- **Government progress report (L-025).** It has no owner template.

### Open owner actions

1. When the demo goes live: create Render, Neon and Cloudflare accounts with billing. An agent follows `docs/deployment/demo-render-neon.md`.
2. Paste `docs/research/local-session-brief.md` into the owner's local Claude session. It covers the blocked government and hosting pages, attendance-system APIs, and the merged-branch cleanup.

3. Before the first client installation: the leader tells the owner from which server size on the virus scanner costs nothing extra (L-064).

No business question is open.

## Recommendation

**The first demo story goes before everything else** (leader, 22 December): a consultant reviews a drawing, stamps it and sends it back. The owner looked at the repository and found little to click. What is left, in order: files of a shared record (#277), then the drawing API (M02-2a) and its screens (#280); the step hooks (#295), then the comment of a decision, which codes C and D need before anything can be sent back; the submittals (#297) and their screens (M02-12b, the contract is in #297); the stamp on the PDF (#285); the "Confirm it's you" dialog (#294), then signing (#282) with its commit service and routes; the timers job; the stored review sheet. Give a free worker the next piece of this path first.

1. **Clear the PR queue** in the table below. One migration at a time, in the order of the table: the worker merges main, numbers with `scripts/renumber_migrations`, runs the whole `apps/api` suite and pushes; the leader reads the merge (`git show --remerge-diff`) and merges on green. Every row waits for the leader's word before it takes its number.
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
4. **Owner's local session.** When its PR (`claude/local-gov-verification`) arrives, review it, fold the findings into `docs/security/government-compliance.md`, `docs/research/hosting-provider-matrix.md` and the attendance design, and pick the UAE production host.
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

The owner is away for the night and wants the build to go on without questions (L-065).

The sessions below are cloud sessions. Most may push only to the branch they started with, so a new job of the same session often reuses that branch, restarted from main. If a session is unreachable from your account, continue from its branch, its PR description and RULINGS §12.

### Pull request queue

Status words:

| Status | Meaning |
| --- | --- |
| MERGE | Approved; merge on green at the reviewed head |
| FIX | Fix list sent to the worker; re-review only those items after the push |
| REVIEW | No verdict yet; run one independent reviewer |
| DRAFT | The worker is still building |

| PR / branch | Slice | Status | What is left |
| --- | --- | --- | --- |
| #277 `claude/pa-uploads` | Files of a shared record, draft migration | MERGE after numbering, session `session_01VEtrwjWE8WgNJVdcaLrkL9` | Approved at 805e512a. Takes **0043** by itself. Then the drawing API (M02-2a): the list answers `{data, page}`, the contract file is in #280. Later: the sweeper job for protected files, the `prv_` sibling, P-SCAN. |
| #262 `claude/pa-ci-images` | P-KEYS part 3: escrow, backups, sealed-store alert, draft migration | MERGE after numbering, session `session_01VEtrwjVCMzr2NeFBti2MSt` | Takes **0044** by itself once main shows 0043. When it merges, RULINGS §3 gets `installation_tenant_id()` as the fourth function of `pm_installation_definer`. **No installation holds real data before it.** The set-up has never run on a real server cluster: raise it with the owner when the first installation gets close. |
| #296 `claude/pd-one-tenant-guard` | Which headcounts may be shown, draft migration | MERGE after numbering, session `session_01VEtrwjZjhiELqqYA4A8yPV` | Approved at 88ba9656. Takes **0045**; the session is paused and needs a message. Then attendance events (M10-2a), plan first. |
| #264 `claude/pa-db-roles` | M11-1b, staff document routes and seeding, draft migration | FIX, session `session_01VEtrwkzw4BDa1dwhKXpwui` | Read at a5464376. Conflicts with main in `api-routes.ts`, `policy.guard.ts` and the contracts events index: merge main, then a number. M11-2a follows. |
| #275 `claude/pd-module-switch` | M04-2a part 2, live progress overview, draft migration | FIX, session `session_01VEtrwkpZTzDgtmYqjELSG9` | Reviewed MERGE at 25f4018d. Five additions sent; the leader reads that delta, then a number. Then M04-3a. |
| #280 `claude/pc-owner-decisions` | M02-11b, the drawing register and the sheet viewer | FIX, session `session_01VEtrwjAzVG6oPJUNyJWEvU` | Third review at 52645c85: some pictures are still left out without a note. Every library warning now gives the note, except a short list. Merges right after the drawing API, then M02-12b. |
| #297 `claude/pd-observability-4` | M02-4a, submittals, draft migration | DRAFT, session `session_01VEtrwnVfxnSCbKbNrHJkXL` | The contract is pushed and the questions are answered. The build follows, on a port of its own until #295 merges. |
| #295 `claude/p1-adr-devices-qr` | P-ENG2, the step hooks, draft migration | FIX, session `session_01VEtrwngCUxJYMWpcYXVXz7` | Review at 68793643: a switched-off module must stop neither the start nor a running record; seven smaller points; export the engine's service for modules. Then the comment of a decision, then the timers job under `pm_timer`. |
| #285 `claude/pa-attendance-staff` | M02-3a step 3, the overlay on the PDF, no migration | FIX, session `session_01VEtrwkrbFzZmUVKtkGMEgH` | Working on the list of 16:00: every stream classed by its use, hidden layers reported. **No stamped file is issued before this is right.** |
| #294 `claude/pa-attendance-ingest` | The "Confirm it's you" dialog, no migration | FIX, session `session_01VEtrwn466G23Fyoq83k1cS` | Second review at 9ef68c73: "Not now" must cancel a sign-in under way. Then company roles (G-2), then the first administrator with the linking of logins to people (2c-2). |
| #282 `claude/p4-authority-rules` | M03-3a, signing with evidence, draft migration | REVIEW, session `session_01VEtrwoDYPRN3DGujx3hLGU` | Third review running at f6aaa432. The branch needs a merge of main (`grt-class-fitness.ts`). The commit service and the routes are the next PR. The session is near its context limit. |
| #293 `claude/p3-contract-routes` | The routes of the contract register, no migration | FIX, session `session_01VEtrwjne6wgE2cj7GzE5fS` | Review at 37c25caf: a typed reference stops the automatic numbering; a contract without a party answers 500. No amount leaked. |
| Meetings, second slice | Who runs a series after its chair, the nightly job, the minutes | paused, session `session_01VEtrwkW8CNZb6ShXjFguDm` | Plan first, when a cloud place is free. |
| Blockers, next slice | M05-3a, responsibility rows | not started, session `session_01VEtrwoHfgXRMepaaJaHqi6` | Plan first, when a cloud place is free. |
| Form templates API | M18-3a, routes | not started, session `session_01VEtrwoQnZvfrc6eiJr8qDR` | Briefed twice, no cloud place yet. The plan comes first, in the PR text. |
| Subcontract tender | Slices S-1 to S-4, plan in the text of #271 | no session yet | S-1 and S-2 can start. `session_01VEtrwnewaHQH6QpSsB34SK` is near its context limit; give them to an idle session below. |
| Demo host | none | waits for the owner | The recurring jobs need a paid Render worker: ask the owner when the demo needs it. |
| Idle sessions | none | no cloud place | `session_01VEtrwmHELibYzHxitvAMdF`, `session_01VEtrwo1qBYCnfUauqx8BGL`. Not needed, tell them to stop if they start: `session_01VEtrwnXP9pJPt6oRE3sGp4`, `session_01VEtrwnZpFmHhVQ7CAHtEqg`. |
| Merged this round | leader | #165, #197, #186, #162, #199, #185, #192, #195, #191, #202, #193, #194, #204, #203, #207, #200, #213, #154, #215, #198, #216, #217, #209, #212, #161, #205, #220, #222, #211, #219, #196, #229, #230, #223, #158, #231, #201, #232, #221, #234, #225, #236, #241, #238, #237, #242, #206, #239, #224, #247, #249, #251, #252, #233, #218, #255, #248, #214, #227, #260, #240, #257, #259, #265, #258, #256, #267, #269, #273, #226, #244, #270, #276, #274, #250, #278, #279, #261, #243, #235, #283, #287, #246, #272, #288, #254, #289, #290, #263, #284, #253, #271, #292, #291, #268, #286, #266, #281, #228 | Done. #122, #123, #208 and #210 are closed. |

## How to resume

1. Read `CLAUDE.md` (it loads automatically with this file), then `docs/LEDGER.md` in full, then `docs/design/RULINGS.md` and `docs/AGENT_PLAYBOOK.md` §9.
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open&per_page=100" --jq '.[] | "#\(.number) \(.head.ref) \(.head.sha[0:7]) \(.title)"'`, then run `scripts/leader/ci_status.sh` on them.
4. Reconcile each PR with the Active work table:
   - for a FIX row, compare the branch's newest commits with its fix items;
   - for a REVIEW row, run a reviewer;
   - for a stalled row (no commit for 30 minutes after its fix items), dispatch your own worker on that branch with the listed items.
5. Start your own workers for Recommendation 2 and 3, up to the session cap, and fill the rest with in-process agents.
6. Update this page whenever active work changes, and before any long pause. Before pushing, run `make check`.
