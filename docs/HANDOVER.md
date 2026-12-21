# Handover

**Last updated:** 2026-12-21, 23:00 UTC. The leader is now `session_01VEtrwmD8H1mTM4H1yxdRJH`. It audited the whole repository and is running **batch A**, ten parallel fix sessions (L-058). Everything you need is in the repository: this page, `docs/LEDGER.md` (L-001 to L-062), `docs/design/RULINGS.md` (§1 to §14), `docs/product/r1-build-plan.md` and `docs/AGENT_PLAYBOOK.md` §9.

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

### On main (as of the merge of #153)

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
- **Code: approval and workflow engine slice 1** (#134, migration 0011).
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

1. **Finish batch A, then clear the PR queue**, using the two Active work tables below. The order changed on 2026-12-21, and it replaces the migration numbers written in the older table rows:
   - steps that may run beside batch A: #167 and #168; a small PR for the flaky forms fuzz test; #139 then #165; #148 and #150; then the migration PRs #162, #161, #157 (still needs its first review) and #154, in that order;
   - #149 (PA-8) and #134 (PA-10) are finished and merged inside batch A;
   - held until batch A has merged: #122, #158 and #123, in that order;
   - each migration takes the next free number when it merges. Do not reserve numbers in advance.

   After each merge, tell stacked and migration PRs to merge main.
2. **Fold L-055, L-057 and L-059 to L-062 into the designs.** Start this before any new module slice, because L-061 changes who signs in. Dispatch one Sonnet worker on a docs branch to apply RULINGS §8, §10, §13 and §14:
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
   - P-CON-1, after #134 and #161;
   - P-WEB2, after #122;
   - P-ENG2, after #134;
   - P-NTF1 and P-DOC1;
   - the M02 document-control chain, the critical path to the stamped review demo;
   - M11-4a roster, then M10-2a. Design first how the database, not only the permission, keeps named people and statuses from a consultant or client host, and the counts route by trade and company (RULINGS §14);
   - the one-tenant startup guard, after PA-1 (RULINGS §13);
   - the module on/off switch on the registry, designed before the next module slices (RULINGS §13);
   - a release, client-copy and upgrade runbook, before the first client signs (RULINGS §13);
   - observability slice 4: the route-class hook, pg pool and runtime metrics, and pino correlation;
   - **remove `escrow_bank` from the demo seed and from `scripts/check_demo_seed.py`** (L-055). Then drop the matching exemption in #161's seed cross-check test;
   - seed wave 2: U-39 (slot 12), U-86 (slot 13), U-43, U-47, U-48a, U-49a, U-51, plus the records in `docs/design/deliveries-and-site-stock.md` §9.1 and `docs/design/dashboards-and-reports.md` §11.8;

   Every module slice ships its demo seed and an end-to-end test of its demo story.
4. **Owner's local session.** When its PR (`claude/local-gov-verification`) arrives, review it, fold the findings into `docs/security/government-compliance.md`, `docs/research/hosting-provider-matrix.md` and the attendance design, and pick the UAE production host.
5. **Device attendance follow-ups** (not started, re-dispatch). Do the first two first. Both came from an automated security review of #132's code on main, and they break company isolation, so they count as blocking:
   - **Party scope on the device list.** `apps/api/src/modules/attendance-devices/attendance-device.controller.ts`: the list route checks `attendance_device:view` against a resource the caller owns, so the list is not scoped to each device's owning party. Scope the list per device owner through the policy service and `withScope`, and add an out-of-scope test.
   - **Audit throttle.** `attendance-ingest.service.ts` shares one audit throttle between unauthenticated bad-signature rejections and authenticated events (`sequence_reused`, state refusals). A flood of bad signatures can suppress the authenticated audits. Give each its own throttle bucket, and test that a flood does not suppress an authenticated audit.
   - HTTP-level test cases for the ingest route;
   - unsafe-number forms in the strict JSON parser;
   - test-vector cleanups;
   - the two #132 findings listed in #162's description, item 8.

   The first two are in batch A (PA-6 and PA-5), with the HTTP-level tests.

   Also check the CodeQL "remote property injection" alert on `apps/api/src/modules/attendance-devices/strict-json.ts`. The code uses `Object.fromEntries`, so dismiss the alert as a false positive with that reason, or add a null-prototype guard and a test.
6. **Review notes from the merged #143, #146, #152, #153 and #155** (non-blocking, give them to the next slice that touches the area):
   - #146: assert the attendance tables in `table-classes.test.ts`. When #122 lands, `AuthSessionModule` goes into `MODULES`, or into `DYNAMIC_MODULES` with a reason. The first project module must add a way into a project, since project nav entries show only when the URL names one.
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

### Batch A (L-058)

Ten cloud sessions, tagged `batch-a`, one PR each. The rules are in RULINGS §12. PA-4 merges after PA-2 and PA-3. #123 merges main after PA-9. If a session is unreachable from your account, continue from its branch, its PR description and RULINGS §12, and ask the owner for the plan and findings archive that the leader sent in chat on 2026-12-21.

| Job | Branch | Session | Status |
| --- | --- | --- | --- |
| PA-1 Database connection safety, startup guard (#176) | `claude/pa-db-safety` | `session_01VEtrwmHELibYzHxitvAMdF` | Merged |
| PA-2 Images, edge caching, deploy settings (#172) | `claude/pa-images-deploy` | `session_01VEtrwoHfgXRMepaaJaHqi6` | Merged |
| PA-3 Database roles, migration errors (#170) | `claude/pa-db-roles` | `session_01VEtrwkzw4BDa1dwhKXpwui` | Merged |
| PA-4 CI builds, scans and starts images (#174) | `claude/pa-ci-images` | `session_01VEtrwjVCMzr2NeFBti2MSt` | Main merged at 0cdd74b. Delta check running, then merge on green |
| PA-5 Attendance ingest (#178) | `claude/pa-attendance-ingest` | `session_01VEtrwn466G23Fyoq83k1cS` | Merged |
| PA-6 Attendance device registry (#171) | `claude/pa-attendance-staff` | `session_01VEtrwkrbFzZmUVKtkGMEgH` | Merged |
| PA-7 Company isolation fitness rules (#173) | `claude/pa-isolation-fitness` | `session_01VEtrwoQnZvfrc6eiJr8qDR` | Merged |
| PA-8 Permission catalogue (#149) | `claude/p3-permission-catalogue` | `session_01VEtrwnewaHQH6QpSsB34SK` | Merged |
| PA-9 Upload integrity (#175) | `claude/pa-uploads` | `session_01VEtrwjWE8WgNJVdcaLrkL9` | Merged |
| PA-10 Approval engine (#134) | `claude/p1-adr-devices-qr` | `session_01VEtrwngCUxJYMWpcYXVXz7` | Merged |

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
| #122 `claude/p2-hosting-adr` | Auth-session BFF slice 1 (ADR-0011) | FIX, session `session_01VEtrwn466G23Fyoq83k1cS` | New owner. Merge main (about 15 conflicts), `pm_identity` in the role source and the startup guard, extra sign-in security tests. Then an independent security review. |
| #123 `claude/p3-attachments-storage` | Attachments slice 2 | Held until batch A, #122 and #158 merge | Merge main and give the migration the next free number. After #175: pass `sha256` on completion, give `copy()` a `contentType`, and add `digest()` to the storage test doubles. Once the scanner works, remove the local-only `mark-clean` route and give tests a scanner double. |
| #154 `claude/p3-money-guard-calendar` | P-MG and P-CAL | FIX, session `session_01VEtrwkW8CNZb6ShXjFguDm` | New owner. Merge main, prove every amount form with tests and what must not trigger, the CON-exemption test. Then an independent re-review. |
| #186 `claude/pc-owner-decisions`, then `claude/pc-installation-and-scope` | Recommendation 2: L-055, L-057, L-059 to L-062 in the designs | FIX, session `session_01VEtrwjAzVG6oPJUNyJWEvU` | The first PR covers logins, visibility and money, with a line-by-line check of L-061 and nine new slices. The answers to its open points are in RULINGS §14 and go into its fix round. Reviewed at 1fd2167: six blocking points, mostly places where a claim amount or a subcontractor login survived. The second PR follows. |
| #185 `claude/p1-adr-devices-qr` | Approval engine hardening | REVIEW at 720c3ae, session `session_01VEtrwngCUxJYMWpcYXVXz7` | All six items are in and green. One more small commit follows: recall and withdraw match the organisation, with a proposal for a submitter who has left. It must merge before any module uses the engine. |
| `claude/pa-db-safety` (restarted) | The relay, the worker and the workflow timer tick as running processes (ADR-0013 D11, ADR-0014 D4) | DRAFT, session `session_01VEtrwmHELibYzHxitvAMdF` | Only the API process exists today, so no event is delivered and no timer fires in any deployment. Needs #174 for the images and #185 for the tick. Adds a signing key adapter from configuration. No module registers a consumer yet (P-ENG2, P-NTF1). The operator CLI of ADR-0013 D5 is still open. |
| #162 `claude/p3-key-port` | P-KEY keys and column encryption | REVIEW at efd72ac, session `session_01VEtrwo1qBYCnfUauqx8BGL` | Green, main merged. First of the migration queue; the migration is `drafts/P-KEY.sql`. |
| M02-1 (new PR) | Document control skeleton (DC-0) | DRAFT, session `session_01VEtrwoDYPRN3DGujx3hLGU` | First link of the critical path. #157 is merged with migration 0012. |
| P-DOC1 (new PR) | PDF renderer, ADR-0017 S1 to S3 | DRAFT, session `session_01VEtrwkrbFzZmUVKtkGMEgH` | Touches the image and compose files only after #174 and #184. |
| #158 `claude/p3-record-grants` | P-GRT record grants | FIX, session `session_01VEtrwjne6wgE2cj7GzE5fS` | New owner. Merge main, `pm_grant_definer` in the role source and the startup guard, the meaning of a grant to a record-only organisation. Then a review. |
| #161 `claude/p3-party-catalogue` | P-PTY party catalogue v2 | FIX, session `session_01VEtrwo1qBYCnfUauqx8BGL`, push after #162 | Subcontractors, suppliers and manpower agencies become record-only (L-061), and the main contractor manages the attendance devices of a record-only employer. `schema-snapshot.test.ts` passes with the fix in #162. After the merge run `scripts/renumber_migrations P-PTY` per `docs/development.md`. Next slice for the same session: remove these personas from the demo seed, with the named exemption in the cross-check test until then. P-CON-1 waits for this PR. |
| `claude/pa-uploads` (new PR) | Upload storage follow-ups: a separate upload identity, an orphan sweep, limits on concurrent completions | DRAFT, session `session_01VEtrwjWE8WgNJVdcaLrkL9` | #187 (sound memory test) is merged. Must merge before #123. The sweep is scheduled once the worker process exists. |
| #188 `claude/p3-permission-catalogue` | Remaining finance permissions stay in the owning organisation | DRAFT, session `session_01VEtrwnewaHQH6QpSsB34SK` | `vat`, `rcm`, `fx`, `period`, `trn` and `tp` have A2. Last change: `taxinvoice` gets A2 and leaves the consultant roles, because an invoice shows the claim amount (L-062). The `ipc` grants follow from the PC-1 design. |
| #168 | Dependabot CodeQL action 4.39.7 | MERGE | Approved at d2beff1. Merge after #174. |
| #184 `claude/pb-dev-stack-updates` (replaces #177) | Valkey, Mailpit and Gotenberg updates, Gotenberg health path | MERGE after #174 | Approved at b1ded62. When main is merged after #174: keep that PR's globs, `NVMRC`, `PACKAGE_JSON`, `IMAGE_POSITION` and docstring, append `"apps/api/test/**/*.ts"` to the scan block, and keep both sets of tests. Also catch a floating tag such as `valkey/valkey:alpine`. Then close #177. |
| #165 `claude/p1-seed-ncr-checker` | Seed checker NCR rules | FIX, session `session_01VEtrwjne6wgE2cj7GzE5fS` | Reviewed at 0361df9. Left: on the contract path the contract's employer decides a cost, not the appointer; the decider's role; the record named in the message; three close checks. |
| Merged this round | leader | #132, #136, #137, #138, #140, #141, #142, #143, #147, #160, #163, #144, #145, #146, #151, #152, #153, #155, #156, #159 | Done. The old sessions are left for the old account to archive. |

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
