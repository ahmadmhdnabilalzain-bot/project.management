# Handover

**Last updated:** 2026-12-22, 00:25 UTC. The leader is `session_01VEtrwmD8H1mTM4H1yxdRJH`. It audited the whole repository, and **batch A**, the ten fix sessions that followed (L-058), is complete and merged. The next round is running: see Active work. Everything you need is in the repository: this page, `docs/LEDGER.md` (L-001 to L-063), `docs/design/RULINGS.md` (§1 to §14), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9.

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
- Today every owner question is answered. The newest answers are L-055, L-057 and L-059 to L-062:
  - no shared server: every client gets its own copy of the master repository and its own installation (L-059, which replaces the shared server in L-055). The master holds every feature, and each copy is private, named after the client and trimmed to fit (L-060);
  - three portals: client, main consultant, main contractor. Subcontractors and labourers have no login (L-061);
  - the client and the consultant do not see the amount of the contractor's payment claims, only their status and delays (L-062);
  - Alexandria is the Arabic typeface, in the app and in documents, and every bundled font must be free for commercial use (L-063);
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

### On main (as of the merge of #189)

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
- **Code: approval and workflow engine slice 1** (#134, migration 0011). No module may use it before its hardening (#185) is merged.
- **Code: authority rule data and generator** (#157, migration 0012), and the document control and quality skeletons (#155).
- **Batch A:** a startup guard and safe transactions (#176), one source for database roles (#170), isolation fitness rules (#173), attendance fixes (#171, #178), upload integrity (#175), the permission catalogue with own-organisation limits (#149, #182, #188), and CI that builds, scans and starts the images we ship (#172, #174).
- **Code: `@pm/signature-core`** (#148, #183).
- **Code: `@pm/progress`** (#150). The progress API slice adds the `PROGRESS_*` codes to the catalogue.
- **Code: web.** The web frame with the MubinFlow theme (#97, #119), the Render and Neon demo and the Helm chart.
- **Code: `@pm/forms`** (#156), the P-HOT module registry and navigation scopes (#146), the P-MIG draft-migration lane and renumber script (#152), and `@pm/charts` with the widget frame (#153).
- **Demo seed** wave 1 (#144).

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
- Cloud sessions are capped at about 8 to 10 at once. A refused start stays pending. In-process Agent workers with `isolation: worktree` fill the rest.
- Messages to remote sessions can be lost. Confirm a brief arrived with `list_events` (kinds user and result), and resend it marked as a resend.
- A CI rerun reuses the old merge ref. After main moves, the PR must merge main and push.
- The governance check keeps ADR numbers contiguous.
- Cloud containers have no Docker, so Testcontainers tests run only in CI. `turbo` cannot spawn, so run package checks one package at a time.
- Migrations are numbered in merge order, and the journal `when` must strictly increase (RULINGS §7). Main ends at **0012**.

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

No business question is open.

## Recommendation

1. **Clear the PR queue** in the table below. Each migration takes the next free number when it merges, so whichever approved PR is green first goes first. Three orders are fixed: #162 before #161, the upload storage follow-ups before #123, and #185 before any module uses the engine. After each merge, tell stacked and migration PRs to merge main.
2. **Fold L-055, L-057 and L-059 to L-062 into the designs.** In progress: #186, then a second PR by the same session (see Active work). Do not dispatch another worker for it. A module slice that starts before they merge reads both PRs first, because L-061 changes who signs in. Together they apply RULINGS §8, §10, §13 and §14:
   - remove what is left of the shared server (L-059): threat model, data classification, spec 01, the onboarding design and the build plan;
   - ADR-0020 and the chat design: `canStartConversation`;
   - remove escrow everywhere: PARTIES, `escrow_bank`, the `escrow` milestone kind and `escrow_stage_flag` in `docs/design/live-progress-report.md`, the reserved escrow report names, and the "developer escrow" item in VISION R4 and ROADMAP Phase 9;
   - spec 05: subcontractor money hidden from the client side and consultants, enforced by CON policies;
   - ADR-0010 and the attendance design: vendor adapters are post-R1;
   - `docs/design/ai-review-hints.md`: no co-signer, the larger evaluation set, class (b) unblocked;
   - `docs/design/staff-and-company-documents.md`: remove `verification_mode`, peer and self-attested modes, and add the `DocumentFieldCheck` notes;
   - L-061: PARTIES and VISION (record-only subcontractors), the review chain, the three portals and sign-in page, the payment status tracker, the authority visit window, fines, U-40 and the demo personas;
   - L-062: spec 05 (payment certificates without amounts for the client side and the consultant), spec 07, the role grants in spec 01 and the permission catalogue, the commercial widgets, and the visibility matrix in PARTIES;
   - a line-by-line check of L-061 against the specs and `docs/product/r1-coverage.md`, with the missing items added to the build plan;
   - `docs/product/r1-coverage.md`: update the affected rows.
3. **Keep the build moving** (L-054) with the next slices from `docs/product/r1-build-plan.md`:
   - P-CON-1, after #161;
   - P-WEB2, after #198 and the first two parts of sign-in slice 2;
   - P-ENG2, after #185;
   - P-NTF1 and P-DOC1, both in Active work;
   - the M02 document-control chain, the critical path to the stamped review demo. The skeleton is on main (#155). Next is P-NUM, then M02-2a, after #123, #158 and P-DOC1;
   - M11-4a roster, then M10-2a. Design first how the database, not only the permission, keeps named people and statuses from a consultant or client host, and the counts route by trade and company (RULINGS §14);
   - the one-tenant startup guard (RULINGS §13);
   - the module on/off switch on the registry, designed before the next module slices (RULINGS §13);
   - a release, client-copy and upgrade runbook, before the first client signs (RULINGS §13);
   - observability slice 4: the route-class hook, pg pool and runtime metrics, and pino correlation;
   - **remove `escrow_bank` from the demo seed and from `scripts/check_demo_seed.py`** (L-055). Then drop the matching exemption in #161's seed cross-check test;
   - seed wave 2: U-39 (slot 12), U-86 (slot 13), U-43, U-47, U-48a, U-49a, U-51, plus the records in `docs/design/deliveries-and-site-stock.md` §9.1 and `docs/design/dashboards-and-reports.md` §11.8;

   Every module slice ships its demo seed and an end-to-end test of its demo story.
4. **Owner's local session.** When its PR (`claude/local-gov-verification`) arrives, review it, fold the findings into `docs/security/government-compliance.md`, `docs/research/hosting-provider-matrix.md` and the attendance design, and pick the UAE production host.
5. **Device attendance follow-ups** (non-blocking). The two isolation findings and the HTTP-level tests are done (#171, #178). Left, unless the code shows otherwise:
   - unsafe-number forms in the strict JSON parser;
   - test-vector cleanups;
   - the two #132 findings listed in #162's description, item 8.

   Also check the CodeQL "remote property injection" alert on `apps/api/src/modules/attendance-devices/strict-json.ts`. The code uses `Object.fromEntries`, so dismiss the alert as a false positive with that reason, or add a null-prototype guard and a test.
6. **Review notes from the merged #143, #146, #152, #153 and #155** (non-blocking, give them to the next slice that touches the area):
   - #146: assert the attendance tables in `table-classes.test.ts`. When #198 lands, `AuthSessionModule` goes into `MODULES`, or into `DYNAMIC_MODULES` with a reason. The first project module must add a way into a project, since project nav entries show only when the URL names one.
   - #152: add a CI guard that fails on `--diff-filter=MDR` for numbered migrations, snapshots and existing journal entries. Make the renumber script write the snapshot and journal to temp files before renaming. After the first real renumber with the script, change RULINGS §7 from "hand renumbering" to the script. Until then they are renumbered by hand, each taking the next free number when it merges (Recommendation 1).
   - #143: the test pinning the default `onDropped` as a no-op asserts little. Slice 3b (#160) replaces it. A client can put an IP in `Host`, and it is exported as `server.address` on inbound spans. It is the client's own value, so this is accepted.
   - #160 (observability slice 3b): `isAllowedSegment` in `span-name.ts` still accepts letter-first raw ids such as `user_12345678`. Reject segments containing four or more digits in a row, with a test. Also assert that the `pm.telemetry.export_failures` point carries only `pm.telemetry.signal`.
   - #155: add `PRICING_NOT_AVAILABLE` to the code-ownership disjointness test when the commercial module lands. The inspections repository slice must use `inspectionVisibilityWithin`, or the equivalent SQL AND with `canView` and `withScope`.
   - #153: in M09-5b, add a `createChartFormatters` test under `TZ=America/Los_Angeles`, the named lazy-chunk budget (60 KB gzip at most) and the route axe test. Throw `CHART_NO_CAPTION` on a blank caption, decide on bps or percent for `SCurveChart`, check that the forecast date is after the last actual, and check that bar category ids are unique.
7. **Other follow-ups:**
   - **Forms fuzz test (from the #181 review):** set `endOnFailure: true` on the long-input run in `hostile.test.ts`, because shrinking a failure there can take minutes. A test timeout cannot interrupt synchronous code, so only the CI job limit stops a true hang.
   - #163 notes: caps are enforced only in `parseExprLimits`. Brand `ExprLimits`, or have `parse()` assert the caps. `grandtotal` in all lower case is not caught by the M09-1 total rule.
   - **Upload storage (from the #175 review), before a file's hash is stored or shown anywhere (#123, signatures):** sign uploads with a separate identity that may only `PutObject` on the pending prefix. Add a sweep and a bucket lifecycle rule for orphaned `stored/` and pending objects. Limit concurrent completions of one attachment.
   - **Permissions (from the #149 review):** the NCR module itself enforces who may decide a cost (the contract's employer, or the subcontractor's appointer), because the grant has no organisation limit. Submittal routes always pass `workflow.openStep` and refuse when no step is open. The record-only slice also removes `stamp:apply` from any role a subcontractor could hold, `site_engineer` included. The attachment denial log (`logWriteDenied`) should fall back to the record ID when a loader omits the resource ID.
   - **Database and engine (from the #176 and #134 reviews):** `TransactionRolledBackError.cause` should record only errors that carry a SQLSTATE. Add `pm_timer` to `RUNTIME_ROLES` in `isolation-fitness.ts` when it gets a login.
   - **Record-only employers (from the #182 and #139 reviews):** `owner_org_id` is defined as the employing organisation, but for a record-only employer the main contractor owns the records. The expiry rows of the staff-document design must name the main contractor's members as recipients. row security on PRV tables keys on `owner_org_id`, so the record-only slice must decide how the main contractor reads and writes their people. The project expiry watch passes the caller's organisation as the list's owner.
   - **Attendance:** a `deviceId` that is not a UUID reaches the database query in `attendance-device.resource.ts`, because the resolver runs before the validation pipe. Validate it first and add a test.
   - **CodeQL on `main`:** docs-only merges skip the analysis, so the next PR shows a neutral CodeQL result ("configuration not found"). Run it on every push to `main`.
   - **Authority approvals (from the #157 review):** AA-2 stores `obtained_by_reason` for every pick by a person, moves a project to a newer rule pack only by an explicit, audited step, keeps old and new values readable for an auditor (the audit log keeps hashes), names the rule pack pin in the audit event, and lets the main contractor act for subcontractors (L-061). In AA-3 the waiver locks its row before it writes the audit event.
   - before #158 merges, add `pm_grant_definer` to `REQUIRED_ROLES` and to the Neon role script (from #170);
   - the domain-error 5xx detail for `CryptoError`;
   - the threat-model wording from ADR-0012;
   - the idempotency `Retry-After` and `params.currentRowVersion` items from #107.

## Active work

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
| #162 `claude/p3-key-port` | P-KEY keys and column encryption | REVIEW of the fix round at 7810d33, session `session_01VEtrwo1qBYCnfUauqx8BGL` | First priority: its fix to `schema-snapshot.test.ts` unblocks #161, #195 and P-NUM. The migration is `drafts/P-KEY.sql`; it gets its number at the merge. |
| #161 `claude/p3-party-catalogue` | P-PTY party catalogue v2 | FIX, same session, push after #162 | Prepared locally: subcontractors, suppliers and manpower agencies are record-only (L-061), and the main contractor manages the devices of a record-only employer. Not in it: the personas in the demo seed (its next slice) and the subcontractor roles (record-only slice). At the merge, run `scripts/renumber_migrations P-PTY` (`docs/development.md`). Must replace `LOGIN_PARTY_TYPES` of #158. P-CON-1 waits for this PR. |
| #165 `claude/p1-seed-ncr-checker` | Seed checker NCR rules | REVIEW of the fix round at d066f24, session `session_01VEtrwjne6wgE2cj7GzE5fS` | Green. |
| #185 `claude/p1-adr-devices-qr` | Approval engine hardening, migration 0013 | REVIEW of the fix round at e9bc35c, session `session_01VEtrwngCUxJYMWpcYXVXz7` | Goes before #158, #154 and the sign-in PR, which also hold 0013 for now. Must merge before any module uses the engine. P-ENG2 adds `workflow:withdraw_for_organisation` for a submitter who has left. |
| #158 `claude/p3-record-grants` | P-GRT record grants | REVIEW at eefafc9, session `session_01VEtrwjne6wgE2cj7GzE5fS` | Security review. It rewrites three policies of the engine, so check it against #185. |
| #154 `claude/p3-money-guard-calendar` | P-MG and P-CAL | REVIEW at c02fe66, session `session_01VEtrwkW8CNZb6ShXjFguDm` | |
| #191 `claude/pa-db-safety` | Relay and worker as running processes, part 1 | FIX, session `session_01VEtrwmHELibYzHxitvAMdF` | Reviewed at 73882a3: a lease of 10 seconds passes validation and stops all delivery without a sign; five test gaps. Part 2 (images, Helm, compose, smoke test) is ready locally, part 3 is the timer tick after #185. The operator CLI of ADR-0013 D5 is still open. The demo needs a paid Render worker for it: ask the owner when the first consumer needs it. |
| #195 `claude/p4-authority-rules` | P-NTF1 part 1, notification registry and tables | FIX, session `session_01VEtrwoDYPRN3DGujx3hLGU` | Reviewed at b576eb2: no leak; two test gaps, a closed list of parameter kinds, protected preferences. Red until #162 merges. Parts 2 (planner) and 3 (list, unread count) wait locally. |
| #198 `claude/pa-attendance-ingest`, replaces #122 | Auth-session BFF slice 1 (ADR-0011) | REVIEW at 35bf0a9 (security), session `session_01VEtrwn466G23Fyoq83k1cS` | Close #122 after the merge. |
| #186 `claude/pc-owner-decisions`, then #193 `claude/pc-installation-and-scope` | Recommendation 2: L-055, L-057, L-059 to L-062 in the designs | FIX, session `session_01VEtrwjAzVG6oPJUNyJWEvU` | #186 was reviewed at 1fd2167 with six blocking points; the fix round is being pushed. #193 is stacked on it and reviewed after its merge. |
| #196 `claude/pa-attendance-staff` | P-DOC1, PDF renderer, ADR-0017 S1 to S3 | DRAFT, session `session_01VEtrwkrbFzZmUVKtkGMEgH` | |
| #192 `claude/pa-ci-images` | Tool downloads in CI with retry, checksum and cache; CodeQL on every push to main; fewer jobs per run | DRAFT, session `session_01VEtrwjVCMzr2NeFBti2MSt` | The worker reports jobs and minutes before and after. |
| #200 `claude/pa-uploads` | Upload storage follow-ups: a separate upload identity, an orphan sweep, limits on concurrent completions | DRAFT, session `session_01VEtrwjWE8WgNJVdcaLrkL9` | Must merge before #123. The sweep is scheduled once the worker process exists. |
| #199 `claude/p3-permission-catalogue`, then a new PR | Party ceilings for `ipc` and `taxinvoice`, then P-NUM | REVIEW at 416d988, session `session_01VEtrwnewaHQH6QpSsB34SK` | P-NUM waits for #162 to go green. M02-2a needs it. |
| #123 `claude/p3-attachments-storage` | Attachments slice 2 | Held until the sign-in PR, #158 and the upload follow-ups merge | Merge main and give the migration the next free number. After #175: pass `sha256` on completion, give `copy()` a `contentType`, and add `digest()` to the storage test doubles. Once the scanner works, remove the local-only `mark-clean` route and give tests a scanner double. |
| Merged this round | leader | #132, #136, #137, #138, #140, #141, #142, #143, #147, #160, #163, #144, #145, #146, #151, #152, #153, #155, #156, #159, then #169 to #176, #178, #179, #181 to #183, #187, #134, #139, #148, #149, #150, #157, #168, #180, #184, #188, #189, #190, #194 | Done. The old sessions are left for the old account to archive. |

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
