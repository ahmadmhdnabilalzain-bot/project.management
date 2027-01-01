# Leader rulings

These are the technical rulings the leader made while reviewing designs, ADRs
and code on 2026-12-07. They bind every design, ADR and code change. A reviewer
checks that a change applies them and does not reopen them. To change one, the
leader records a superseding ruling here in a PR. Do not edit an old ruling.

Owner instructions are in `docs/LEDGER.md`, and the ledger wins over this page.
Architecture decisions are in `docs/decisions/`. This page holds the smaller
rulings that sit between the two.

## 1. Scope and parties

- Scope ends at handover. There are no residents, occupants, rentals or FM features (L-042). Warranties and the asset register are handover documents only: no post-handover alerts and no asset QR (L-042, L-049).
- The host is the investor (owner and developer are one party type) or a consultant, including a PMC (L-043, L-045). Every other party is a guest organisation inside the host tenant.
- R1 login parties: developer, PMC, PQS, lead and supervision consultants, invited design sub-consultants, and enabling and main contractors. Everybody else is record-only: nominated and domestic subcontractors, suppliers, manpower agencies, labs, TPI, authorities, the master developer, the insurer and the bonding bank. (Amended 2026-12-22: L-061 took the login from subcontractors, and L-055 removed escrow.)
- Party type `mep_consultant`: class consultant, consultancy tier, appointed by the owner under a parentless consultancy contract. An `mep` specialism on `lead_consultant` is only for an MEP designer that the lead consultant or a contractor appoints.
- PMC and PQS (`cost_consultant`) map to the `owner` side wherever a design groups parties.

## 2. Table classes and row-level security

- Table classes: TEN (tenant), WSH (project-wide), GRT (per-record grant), PRV (private to one organisation), CON (contract-scoped money) and TND (tender).
- **R7.** Anything derived from a CON record is CON: child rows, snapshots, renditions, comments, index rows, events and notifications. WSH and GRT rows carry no amounts, no CON ids and no price-bearing free text. At most they carry a `has_cost` flag.
- **R9.** Each table has one class. A row derived from a CON record never lives in a WSH, GRT, PRV or TEN table with a nullable `contract_id` and a conditional policy. It goes in a sibling table with `contract_id NOT NULL`, the CON restrictive policy and the parent's other policies. Readers that need both use a `security_invoker` UNION ALL view. The same holds for GRT: a module whose subjects span classes uses a base WSH table with `grt_` and `con_` siblings.
- Policy shape: one PERMISSIVE `tenant_project_scope TO pm_app` policy, plus RESTRICTIVE class policies that are explicitly `TO pm_app`. Policies never use OR, and there is one policy per command where commands differ. The participant comes from `app.participant_id`, never from a read of the participant table.
- The `app.*` request settings (`app.tenant_id`, `app.party_org_id`, `app.participant_id`, `app.principal_keys` and the others) are set once per transaction by the API core request context. Modules never set them.
- Global tables are exactly five: the tenant registry, `identity`, `identity_tenant`, the project host index and `break_glass_approval` (ADR-0019). Amendment 2026-12-22: a sixth, `installation`, arrives with the one-tenant guard (§13). It holds one row that says whether more than one tenant is allowed; it names no tenant.
- Subcontract money (CON) never reaches the consultant or the client, but subcontractor delays do (L-039). Only the employer side of a contract adds or removes contract parties. The `contract` header is WSH and holds no amounts. A nominated subcontractor's money stays hidden until the owner answers question m.
- CON writes happen only inside a transaction of a contract-party actor, or through a registered job role with a fitness entry and mutation tests.
- Project hierarchy subtree queries use `starts_with`, never `LIKE`.
- **Restrictive class policies are named and real.** The fitness rule `class-restrictive-policy-missing` (#125) looks for `grt_record_grant` on GRT tables, `prv_owner_org` on PRV tables and `con_contract_party` on CON tables. When the first GRT, PRV and CON slices land, the rule must also reject a trivial predicate (`true`, or one that does not read `app.participant_id`, `app.party_org_id` or the contract-party membership). Each of those slices adds that check and a mutation test.
- **CON consumers run as the contract party.** An outbox consumer that reads or writes CON rows binds the event's contract party and runs inside that party's transaction scope. The start-up guard in `event-scope.ts` is not enough on its own. The first CON consumer slice adds a per-event check and a test that a consumer of another party gets nothing.
- **ADR-0014 engine, slice 1.** A `RecordStateHandler` that returns a `followOn` fails closed with 422 `FOLLOW_ON_NOT_SUPPORTED` until slice 2 implements follow-ons in the same transaction (ER-10). Work items are PRV: only the owning organisation reads them. The roles `pm_timer` and `pm_workflow_definer` are created with SQL on Neon and in the Helm chart, never in a console.

## 3. Definer functions (R10)

- FORCE RLS stays on every tenant table. The only two exceptions are the search candidate function (ADR-0016) and `chat_is_member` (ADR-0020). No new ones are added.
- Every SECURITY DEFINER function pins `search_path`, revokes EXECUTE from PUBLIC, takes no tenant argument (it reads the transaction's tenant), is listed in the fitness registry and has mutation tests.
- A definer is owned by a dedicated NOLOGIN role. Each table it reads or writes carries a policy `TO <that role>` with only the tenant predicate, plus the project predicate where the table has one, read from transaction settings. The role holds only the grants it needs. `pm_app` gets EXECUTE only. The pattern is ADR-0016 condition h.
- Routine retention purges use a registered retention job role, never break-glass.
- Amendment 2026-12-22: `pm_installation_definer` owns the three functions of the one-tenant guard (#214), the trigger on the tenant registry included. They take no tenant argument. They run before a tenant is bound, so the role alone has a policy `USING (true)` on the tenant registry, and each function is listed in the fitness registry with that reason.
- Amendment 2026-12-22, second: `pm_installation_definer` also owns `installation_tenant_id()` (#262). It takes no argument and answers the one tenant of the installation, for processes that run before a tenant is bound.

## 4. API contract

- **R1.** JSON field names are camelCase, matching `@pm/contracts`. Database columns are snake_case.
- **R2.** Concurrency uses the `row_version` column. Clients send it in `If-Match`. Responses carry `rowVersion` and an ETag. Request bodies carry no version field. A mismatch is 409 `STALE_VERSION`.
- **R3.** A 409 is used only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other business rule, including duplicates and closed states, is a 422 with its own stable top-level code. There is no generic `CONFLICT` and no `BUSINESS_RULE_VIOLATION` wrapper.
- Ids: a missing or hidden id in the URL path, or a query-string id that scopes a read, is 404 `NOT_FOUND`. An id in the body is 422 `REFERENCE_INVALID`. Authorisation failures are 403 `FORBIDDEN`. There is no `POLICY_DENIED`. Step-up is 401 `STEP_UP_REQUIRED`.
- **R5.** Project-owned routes sit under `/v1/projects/{projectId}`. That includes workflow decisions, jobs, uploads, signatures and form submissions.
- **R6.** Idempotency is one platform store. Its scope is (tenant, tenant user, key), with a fingerprint of the method, route template and body hash. Only 2xx responses are stored. The order is authenticate, authorise, replay, then state checks. A bounded `lock_timeout` gives 409 `IDEMPOTENCY_IN_PROGRESS`.
- `/api` prefix: the API serves every route under `/api` through the Nest global prefix, with no exclusions. The probes are `/api/health` and `/api/ready`, and the other routes include `/api/openapi.json` and `/api/auth/*`. Caddy uses `handle /api/*`, not `handle_path`. The Vite proxy does not rewrite. `render.yaml` and the Helm probes use the prefixed paths. A test asserts that `/health` returns 404.
- Each shared problem code has one owner, listed in `docs/api/conventions.md` §6.3.
- The money guard (`MONEY_IN_TEXT`, `MoneyGuard.check`) runs on every free-text write to a WSH, GRT or TND field. A currency marker next to a number is rejected with 422 and `params.field`. CON fields are exempt. Modules never write their own check.
- Batch invitations: a batch over 200 rows is a 400 shape error. Idempotency replay runs before the per-row checks. Single invitations allow 30 per inviter per hour. Batch allowances are separate and configurable: 3 batches per inviter per hour and 1,000 invitations per tenant per day.

## 5. Shared pieces (R8)

Each of these exists once and every module uses it:

- the `Blockers` port and register;
- `NumberingService.allocateNumber`, keyed on the project code (`projects.code`, uppercase-normalised and unique per tenant; 422 `PROJECT_CODE_MISSING` until the code is required);
- the ADR-0014 approval and workflow engine. Its `lockRecord(tx, recordRef)` hook is lock (1) on every path;
- the ADR-0015 notification planner (no direct sends);
- ADR-0017 document jobs with `commercialScope`;
- `ContractDates.get` over the WSH insert-only `contract_date_entries` table, owned by the variations and EOT design with spec 05;
- `ApprovedSamples.get` and `MaterialSamples.publishApproved`, owned by the material-samples design.
- **One owner per shared table** (R1 build plan, risk 5): `authority_inspections` is owned by the authority design (AA-4), and quality reads it through that module's port. `project_person` is owned by staff documents (SD-4). The tables the AI features share are owned by the project assistant (AS-0), and AI hints (AIH-1) adds only its own tables. A slice that needs another module's table uses that module's port, never the table.

## 6. Domain rulings

- **Delay causes:** owner, consultant, main_contractor, mep_contractor, subcontractor, supplier, authority, neutral and unknown. A neutral cause carries `neutral_cause` (weather, force_majeure or other). There is no "mixed": concurrent causes are separate rows.
- **Authority inspections:** the contractor-side party whose scope is inspected records them. Consultant-class and developer-class roles and the host's project roles view and comment. The baseline does not include comment rights.
- **Baseline:** R1 has a baseline lock with mode approve or acknowledge.
- **Deadlines:** one clock. The deadline is checked against server time after the row lock is taken, in the same transaction as the insert, with `clock_timestamp()`. Expensive work runs before the lock. There are no in-flight counters.
- **Tender:** TND class with the `pm_bidder` and `pm_seal` roles. `pm_seal` holds `UPDATE (row_version)` on `tenders` with a `TO pm_seal` policy and takes `SELECT ... FOR UPDATE` on the tender row. The tick, the opening and the award take the same lock. Bidders read only their own organisation and user rows. Onboarding has a `tender_guest` invitation kind.
- **Material samples (L-050):** submittal kind `material_sample`, with the photo roles `sample_submitted` and `sample_approved` on the GRT revision. Every as-approved photo needs its own price-free confirmation, and the consultant confirms it before it is published. Publication links are the one sanctioned exception to R9 for GRT: fitness-registered, insert-only and audited. A takedown is an insert-only retraction row written by a definer.
- **Approved materials publication (U-51).** `approved_materials`, which the delivery log and stock lite read, is the second sanctioned exception to R9. It is a registered, fitness-listed, insert-only publication, written by a definer when a material submittal is approved, with an insert-only retraction row, the same pattern as the approved-sample publication links. No other R9 exception exists.
- **Contracts (P-CON, `docs/design/contracts-minimal.md`).** ADR-0005 Amendment 4 is the schema of record, with these rulings on the design's Q-CON-1 to Q-CON-8:
  - New tables are singular (`contract`, `contract_party`, `contract_commercial`). `participants` keeps its name.
  - The CON restrictive policy is named `con_contract_party` everywhere. Designs that say `contract_isolation` mean this policy.
  - Contract definers are owned by the NOLOGIN role `pm_contract_definer` with `definer_scope` policies (R10), not by `pm_migrator`.
  - The header is WSH and holds no amounts. Money lives in `contract_commercial` (CON, one row per contract). Only the employer side writes it; the contractor side reads it.
  - With two main contracts (L-045), the first parentless `main` contract is primary and stays primary in R1.
  - `reference` is NOT NULL, allocated by `NumberingService` when absent.
  - `ContractDates` is built in P-CON-2, not in variations V4. Ports take the caller's transaction, not a `viewer` argument.
  - Ending an appointment whose holder has a role on a contract where the appointer is not the employer is refused with 422 `APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES`.
  - No contract status or closure in R1. A subcontract is a `contract` of kind `subcontract`, and plant hire uses kind `supply`.
- **Staff documents (L-046):** class PRV, visible only to the employer. For viewers without a grant, per-employer counts show only for employers with at least 5 people. Smaller employers fold into one "other employers" row, shown only if it has at least 5. `person_induction_state` is GRT, and `project_person` is WSH.
- **Handover:** a per-project advisory lock, exclusive in certification and shared in the population writers. An empty close-out checklist is 422 `CLOSEOUT_CHECKLIST_EMPTY` unless there is an audited `packageNotRequired` declaration. The taking-over certificate is R1. `handover_settings` is WSH.
- **Attachments:** slice 1 is TEN-class. Before any GRT, CON or PRV module attaches files, attachments gain `grt_`, `con_` and `prv_` siblings that carry the parent's policies. A file or its metadata is returned only through a parent record the caller can read, and 404 otherwise.
- **AI release:** the assistant widget is R1. Hint check class (a) is R1, class (b) is R1 if its accuracy gate passes, and classes (c) and (d) come later. Production use needs owner question k answered yes. The demo runs on synthetic data.
- **Attendance:** toolbox-talk attendance recorded by the presenter is `presenter_asserted`. Only `source = manual` site attendance needs a supervisor co-sign.
- **Device attendance (L-053), superseding the ADR-0010 D6 release split:**
  - The device registry, enrolment with two-person activation, signed ingest, kiosk attendance, vendor terminal adapters (biometric, face, card, turnstile) and the minimal worker deployment record are all R1.
  - Vendor terminals connect through one `AttendanceDeviceAdapter` port, in push mode (signed webhook on the ADR-0010 HMAC tier) or pull mode (an edge gateway or vendor API polled by a registered job). R1 ships the generic push protocol, a CSV import for export-only terminals, and the demo simulator. A brand-specific adapter is added per client behind the same port.
  - No biometric template, image or raw sample reaches the platform. The device matches locally. An event carries the device id, the device sequence number, the worker reference, the device time, the server receive time, the direction and the verification method (`device_verified`, `card`, `qr`, `manual`).
  - Ingest is idempotent on (device id, device sequence). An offline device buffers signed events and uploads them in order. A device-time skew beyond the configured limit is kept and flagged, never silently corrected.
  - Visibility: the organisation that owns the device (usually the main contractor running the gate) and the worker's employer read the events. Other parties see per-employer headcounts only, with the staff-documents threshold of at least 5.
  - Attendance holds no pay rates or amounts. Payroll reads it through its own CON or PRV records.
  - The demo simulator exists only under `DEPLOYMENT_PROFILE=demo`. It posts signed events for the seeded devices so the demo shows a live muster list, late arrivals and manpower in the daily log.

## 7. Operations and CI

- Migrations are numbered in merge order. A migration's drizzle journal `when` is greater than every earlier entry, because the migrator skips one that is older than the last applied migration. A unit test enforces this. When two migration PRs are open, the second merges main and renumbers before it lands.
  - **Amendment (2026-12-22):** a PR keeps its migration in the draft lane, `apps/api/drizzle/drafts/<slice-id>.sql`, and `scripts/renumber_migrations` gives it the next free number just before the merge. #162 and #195 landed this way. Nobody renumbers by hand.
- With `NODE_ENV=production`, `DEPLOYMENT_PROFILE` must be set to `demo` or `production`. An unset profile or `local` stops startup. The demo persona entry exists only under `demo`.
- Neon roles are created with SQL, never in the console, and a check asserts `rolbypassrls = false`.
- Gitleaks: the only accepted way to clear a fixed false positive is a `.gitleaksignore` fingerprint pinned to commit, file, rule and line, with a comment saying the commit never reaches main. Path-wide and rule-wide ignores are not allowed.
- The third-party dev-stack image scan is informational and never a required check. The blocking image scan covers our own images only.
- **Identity and sessions (ADR-0005 Amendment 1, ADR-0011).** There is no `ensure_identity`. Identity rows are resolved and created only through `identity_for_subject`, owned by `pm_identity`. The production profile refuses the local key provider, so a managed key adapter is a prerequisite for the BFF in production. Sessions use their own Valkey instance with `maxmemory-policy noeviction`, separate from the queue instance.
- **Telemetry mode.** The production profile needs an explicit `TELEMETRY_MODE`, and accepts only `off` or `otlp`. `console` is for local and demo use.
- **Problem details never leak internals.** A 5xx response carries a generic `detail`. The domain error's own message goes to the log through the error serializer, never into the response.
- Security log lines: sign-in and sign-out, rate-limit refusals, policy refusals, step-up, QR resolution and device ingest refusals all log through `securityEvent` (`apps/api/src/platform/logging/security-event.ts`). It is the only logger call that may carry the client IP, and only when `SECURITY_LOG_CLIENT_IP` is on. The audit log never holds an IP. No module writes its own security log line.

## 8. Owner decisions L-055 as technical rules

- **One shared production deployment (L-055 g).** Withdrawn by the owner in L-059. See §13.
- **Chat reachability (L-055 j).** One server-side check, `canStartConversation(initiator, recipients, project)`, decides every new direct message and every group-channel membership change. Only a member of a consultant party (lead, supervision, PMC, PQS or an invited design sub-consultant) or of the client side may start a conversation that includes a client-side user (the owner, investor or developer party, and the host when the host is the client side). The client side may start a conversation with anyone. Anyone may reply inside a conversation they were added to. Other members may add a client-side user to a group only if they are consultants. All other pairs on a shared project may start conversations freely. The UI never offers what the check would refuse. The refusal is 403 `CHAT_PARTY_NOT_REACHABLE`, and a test covers every party-class pair in both directions.
- **Escrow is out of scope (L-055 i).** No release contains an escrow bank party, an `escrow` milestone kind, an `escrow_stage_flag` or an escrow progress report. Remove these from designs, PARTIES and the reserved report names. A reviewer rejects any change that adds them back.
- **AI hints (L-055 k).** The model's hosting region is not a constraint. Hints stay behind the per-project switch, which defaults to on for commercial tenants. A tenant flagged `government` defaults to off and cannot switch it on until GOV-12 and GOV-21 are verified and a ruling here lifts the block. Prompts and outputs follow ADR-0018 redaction, so no personal data reaches the model beyond what the drawing itself carries.
- **Subcontractor money (L-055 m).** The client-side and consultant parties never read any subcontract's price, payments, retention, variations' values or commercial terms, nominated or domestic. These columns live in CON-class tables, or behind a definer that projects them away, so RLS enforces the rule, not the UI. Quantity and progress facts stay visible. A fitness test asserts that no client-side or consultant role holds a grant on those columns.
- **Attendance adapters (L-055).** R1 ships the vendor-neutral signed ingest API, device enrolment and the kiosk. No vendor adapter is in R1. A later adapter maps one vendor's API or export onto the existing ingest contract and never changes that contract.

## 9. Rulings sent to workers on 2026-12-07, 22:30 to 23:10 UTC

These were sent in worker messages before the L-056 handover. They are recorded here so no reviewer depends on chat history.

- **NCR cost decision (#139, docs/design/04-quality.md).**
  - Issue sets `pending_decision` when a contract resolves, **or** when the responsible organisation is a subcontractor with no subcontract (§3.3a). The drift-test sentence carries the same exception.
  - The audit list holds `ncr.no_contract_decision_recorded` and `ncr.no_contract_decision_superseded`.
  - The decider is never the raiser, delegation included.
  - The closer is never **anyone in the audited decider history of that NCR**, not only the current `cost_decided_by`. A different user may replace a decision.
  - `CHECK ((cost_decided_by IS NULL) = (cost_decided_at IS NULL))`.
  - The demo seed checker enforces the NCR rules: `has_cost` true means exactly one `estimated` row; `pending_decision` means no row; `decided` without a basis means exactly one row; a set `no_contract_basis` means `decided`, no row and `has_cost` false; and the decider is neither the raiser nor the closer.
- **Material publication definers (#142 follow-up #159).**
  - `pm_material_pub` holds a column-limited SELECT policy on `approved_materials`, its fourth policy.
  - `retract_approved_material(approved_material_id, reason)` takes only those arguments and reads the tenant and project from the row.
  - A mutation test drops the policy and shows retract fails.
  - Dashboards AC-U44-1 says "never an event the viewer fails `canView` for".
- **Module skeletons (#155).**
  - Numbering registrations are data only: `DWG` for drawings, `SUB` for submittals.
  - A module registers only the problem codes conventions §6.3 assigns to it, plus `RESUBMISSION_ACTIONS_OPEN`. Other design codes join with their slice.
  - `PRICING_NOT_AVAILABLE` has one owner, the commercial module's contracts folder. Other modules import it, and the duplicate-code test enforces this.
  - A table joins `table-classes` in its own migration PR.
  - `visibleInspections` may resolve involvement at organisation level only as a narrowing filter, ANDed with `canView` and `withScope`, and never as a grant. A test proves a user of an involved organisation outside the zone scope sees nothing.
- **Observability slice 3b (#160).**
  - The size of about 1,300 lines is accepted.
  - The `pm.event.type` and `pm.consumer` label values are closed sets, built once at module init from the registered event contracts and `defineConsumer` names. Unregistered values are dropped or bucketed to `other`.
  - `pm.queue` stays a strict pattern until a queue registry exists, with a TODO naming that slice.
  - The db operation label is a closed list. The table label may stay a pattern.
  - Slice 4 is now the route-class hook, pg pool and runtime metrics, and pino correlation.
- **Observability slice 3a (#143).**
  - Values that look like an Emirates ID or an IP address are blocked in every attribute except `server.address`.
  - A scrub failure is counted and logged without its value, never passed through.
  - Event names are checked like span names.
  - The scrubber fails closed.
- **Registry (#146, P-HOT).**
  - The module scan is recursive.
  - `DYNAMIC_MODULES` lists the modules registered dynamically, starting with `AuthSessionModule`.
  - A nav-to-route test replaces the typed Link union.
  - `NavEntry.scope` is `app` or `project`, and the side nav resolves `$projectId`.
- **Device ingest.** A schema failure of the whole body after a valid signature is `400 VALIDATION_FAILED`, and nothing is stored (conventions §6).
- **Contracts (P-CON).**
  - P-CON-1 starts after #134 (engine slice 1) and P-PTY (#161) merge.
  - P-CON-1 replaces #134's provisional `contract_party`.
  - The full design is `docs/design/contracts-minimal.md`, with the rulings in §6.

## 10. Owner decisions L-057 as technical rules

- **AI hint gate.** The leader signs every gate record. There is no co-signer, and O-2 is closed. Class (b) ships to production once its gate passes. The gate's evaluation set grows to at least 100 planted hints and 100 clean sheets per class, written from cited code clauses and real-format drawings by a worker who never sees the prompts. The ADR-0008 H3 thresholds are minimums. Any change to the model, prompt, effort, catalogue or corpus needs a new run, and the startup validator still refuses a stale record.
- **Staff document check.** Uploading a document runs the `DocumentFieldCheck` job. It extracts fields from the attachment, compares them with the entered fields, and writes `document_check_notes` rows (PRV, same class and visibility as the document). The job and its notes never change the document's clearance, never block a write, and never return a 4xx. A failed or unavailable check writes a note saying the check did not run, never a silent pass. `verification_mode`, peer verification and `self_attested` are removed from the design. The extraction runs through the ADR-0008 boundary with redaction, and the model's location is not a constraint (L-055 k). Government tenants follow the same AI switch rule as hints (RULINGS §8).

## 11. Rulings sent to workers on 2026-12-07, 23:25 UTC

- **Schema snapshot test and the draft lane (#152, raised on #162).** `schema-snapshot.test.ts` must not fail just because a slice adds its table as a draft, and it must not stop guarding the snapshot either.
  - When `apps/api/drizzle/drafts/` holds drafts, the test reads the table names each draft creates or alters (`CREATE TABLE` and `ALTER TABLE`, schema-qualified or bare) and leaves exactly those tables out of the comparison.
  - Every other table must still match the latest snapshot exactly.
  - With no drafts, the test is unchanged.
  - Tests cover four cases: a draft-owned table is ignored; a table changed with no draft still fails; a draft naming an unknown table fails with a message naming it; and an empty `drafts/` keeps the strict comparison.
  - A slice never hides its table from `schema/index.ts`. The renumber script regenerates the snapshot from that file.
- **CodeQL false positives.** An alert whose source is a product constant or a test fixture is dismissed with a written reason by someone with security-events access. At present that is the owner's local session (local-session brief, Part C). Code is never renamed or reshaped only to quiet the scanner. CodeQL is not a required check.

## 12. Rulings for batch A (L-058), 2026-12-21

- **Database transactions.**
  - One transaction runner owns the client from checkout to release. `withScope` and `withTenant` both go through it.
  - A client goes back to the pool only after a confirmed COMMIT or ROLLBACK. In any other case it is destroyed.
  - An unknown COMMIT outcome is reported as an error, never as success.
- **Runtime login.** The API refuses to serve with a login that is a superuser, has BYPASSRLS or owns application tables. The check reads the catalogue, not the role name. Production guards depend on the effective deployment profile, never on `NODE_ENV` alone.
- **Database roles.** Every role a migration names is created by both the local and the Neon set-up scripts. A test compares the three lists.
- **Object storage** is mandatory in every profile except `local`.
- **Images.** CI builds, scans and smoke-tests every image we ship. A document that a test reads counts as code when CI decides what to run.
- **Attendance ingest.** The order is: header shape, address limit, device lookup, signature, replay check, device limit, then parsing. The signature is checked over the raw bytes first. Only when that fails, and only for a known active device within a small failed-signature budget, is the body parsed once and checked in its canonical form (ADR-0010). A spent budget never refuses a sender whose raw bytes verify. One bad event never fails its batch.
- **Attendance staff.** State changes, credential actions and `attendance_event:view` are limited to the device's owning organisation. The main contractor may approve a subcontractor's device. Once subcontractors are record-only (§14), the main contractor acts as the owner of their devices. Lists filter by visible organisation in SQL, before pagination.
- **Isolation fitness.** Catalogue tests also cover table privileges beyond the four data verbs, views, definer functions (one registry) and object ownership.
- **Permissions.**
  - A role that the spec limits to its own organisation, books or legal entity carries condition A2, and the generator fails without it.
  - The `contractor_review` step uses its own permission, `submittal:check`, which never grants the consultant's approval codes.
  - Every review step has at least one role that can decide each outcome. A matrix test proves it.
  - Every controller route declares a permission or an explicit, reasoned public marker.
- **Uploads.**
  - `complete` takes the client's SHA-256. The server hashes its own stored copy and compares the two before the status changes.
  - Each attempt writes to a new stored key. The pending object is deleted only after the status change commits.
  - A losing attempt deletes only its own copy and returns the winner's result.
- **Approval engine.**
  - A record has at most one instance that is not closed. A new revision starts a new instance linked to the previous closed one. Closed is final.
  - A blocker uses the steps `clear` and `confirm` in one instance. Reassigning withdraws the instance and starts a linked one.
  - An RFI uses the steps `answer` and `accept`, where accept may be deemed.
  - Discarding a draft revision is a module action with no engine call.
- **Attendance ingest, amended 2026-12-21.** The canonical check applies to a known device with an active credential, whatever the device's state. This replaces "known active device" above.
- **Attendance staff, amended 2026-12-21.** The device table stays WSH, and the API applies the narrower rule above. A hidden device and a missing one give the same answer on every route. Until contract parties land (P-CON-1), any active main contractor on the project oversees every subcontractor. That slice narrows it to the contract's own employer.
- **Blockers.** The organisation that raised a blocker confirms that it is cleared. A blocked subcontractor has no login (§14), so the main contractor raises and confirms for it.
- **Approve only what you can see.** In every role, `attendance_event:view`, `attendance_event:approve`, `attendance_review:view` and `attendance_review:decide` must carry the own-organisation condition (A2). Other parties use `attendance_headcount:view`. A fitness test over all roles checks it.
- **Approve only what you can see, amended 2026-12-21.** The own-organisation condition (A2) covers every action on `attendance_event`, `attendance_day` and `attendance_review`, in every role. The fitness test checks the three resource names, so a new action is covered from the start. This includes consultant inspectors, who see counts (§14).
- **Private records stay with the owning organisation.** Every action on a resource backed by a PRV table (staff and company documents, their expiry items and PRO cases) carries A2 in every role. The fitness test over all roles checks the resource names.
- **Attachment routes** refuse everyone until a module registers a parent resolver. Each module slice registers its own, with a test.
- **Image scan.** A fixable finding is fixed in the Dockerfile. An exception is allowed only when no fixed build exists upstream: one entry per CVE, limited to the path, with a reason and an expiry of at most 30 days. A CRITICAL finding needs the leader's decision.
- **Definer registry.** Every `SECURITY DEFINER` function has a row in the test registry `definer-registry.ts`. The three functions owned by `pm_migrator` (ADR-0005 Amendment 1) stay as they are. Every new one is owned by a dedicated NOLOGIN role (§3).
- **Per-person records with named readers** (`dashboard`, `report_schedule_recipient`, `report_delivery`). No existing class fits them. The first dashboards slice designs their class and policies in an ADR-0005 amendment, before any such table lands. It must cover the owner listing and revoking readers, who may write reader rows, and shares to a whole participant, with no OR inside a policy. It supersedes the per-person policies in `docs/design/dashboards-and-reports.md`. The same slice sets `app.user_id` in the request context and teaches the table-class fitness rules the new class.
- **`identity_tenant`** gets row-level security enabled with no policy (ADR-0005 Amendment 1), in its own small migration after batch A.

## 13. Owner decisions L-059 and L-060 as technical rules

- **One client, one installation.** Each client has its own server, database, object store, Keycloak and keys. Nothing is shared between two clients. No feature may read, list or sign in across installations.
- **One tenant row per installation.** An installation holds exactly one tenant: the host. Outside the `local` and `demo` profiles, the API refuses to serve when it finds more than one. A fresh installation holds none until its first administrator is created, and creating a second is refused. The count goes through a registered definer (§3), because the runtime role cannot count tenants under RLS. This guard is its own small slice, after PA-1 merges.
- **Keep the existing tenant column and policies.** The company-to-company rules (party scope, contracts, private rows) are built on the same database machinery. Removing the column would mean rewriting every table and policy for no gain to a client. No slice removes it, and no slice adds work that only matters between two clients.
- **Stopped work.** The operator plane that manages many clients, sign-in across several hosts, and any per-client billing or plan logic. `docs/design/tenant-onboarding-and-host-admin.md` keeps only the first administrator, the organisation directory and guest invitations.
- **Company isolation stays blocking.** A finding that lets one company on a project read another company's restricted data is still a blocker.
- **Client copies.**
  - A client copy is a private repository, named after the client and made from a tagged release of the master. It is a duplicate, not a GitHub fork, because a fork of a public repository cannot be made private. The master stays its upstream remote.
  - Every fix lands in the master first, then goes to each client copy as a merge from the next release tag. A security fix goes to every client copy.
  - Client adjustments go first into configuration, templates, rule packs and branding. Code changes for one client go in a separate, named place, so that merges from the master stay clean.
  - A client adjustment that other clients could use moves to the master.
  - Each copy keeps the full CI. Migrations are never renumbered or edited in a client copy. How client-only migrations are numbered is designed before the first client copy is made.
- **Amendment to "full CI" (2026-12-22, `docs/design/release-and-client-copies.md` §6).** A client copy may switch off checks that are not required: whole workflows in its GitHub settings, and single jobs by a repository variable. No shared file is changed in the copy. The eight required checks always run.
- **Built to be adjusted (L-060).** The master holds every feature. The usual client requests must need settings, not code:
  - colours and logo come from the theme tokens;
  - labels come from the translation files;
  - extra fields come from the forms package;
  - a module can be switched off, which hides its navigation, refuses its routes and stops its jobs, and keeps its data. The switch is designed on the module registry before the next module slices are built.
- **Support.** Every installation reports its client name, release version and commit in its health output for signed-in administrators and in every log line, so a support call leads straight to one repository and one version.
- **Client-hosted installations.** Whoever runs the database server can read everything in it, including subcontract money that the app hides from the client side (L-055 m). The offer to a client that wants to host must say so in plain words.

## 14. Owner decisions L-061 and L-062 as technical rules

- **Portals.** Three portals: client side, consultant and main contractor. Each has its own navigation, landing dashboard and widget set, built from one codebase and the module registry. The default project template has one participant of each. A second consultant is an option on the project set-up, not the default.
- **Sign-in.** The party choice on the sign-in page only sets the look and the destination. The account decides the party and the rights. A person who picks the wrong party gets a clear message after signing in and is sent to their own portal. The choice never appears in an authorisation decision.
- **Subcontractors are record-only.** The classes `subcontractor` and `supplier` have no users. Every flow that began with a subcontractor starts with the main contractor, which names the subcontractor on the record. The subcontractor's stamp is part of the uploaded file. `docs/product/PARTIES.md`, the review chain, the blocker flow, U-40 and the demo personas change to match. Roles of these classes are removed from the catalogue in their own slice. Nominated subcontractors follow the same rule. For every record-only employer the main contractor acts as the owner: it enters, holds and sees the workers' documents, and it manages the devices. The record-only slice moves these rights in the same PR that removes the logins, so no record is left without a manager. L-061 names only subcontractors and labourers. Keeping suppliers without a login is the leader's decision, because they had none in R1 anyway.
- **Bidders** are possible main contractors, so the limited tender login (L-049) stays.
- **Payment status in R1.** A light tracker joins R1: for each payment claim that a contractor raises to the client under its own contract (never a subcontract claim, L-039), its stage, the due date, the days late and who holds it. The amount, and any attached document that shows it, is readable only by the contractor that raised it (L-062). It sits in a separate row that only the contractor can read, so the database enforces the rule. No value derived from the claim amount appears in any total, percentage, export, search result, notification or assistant answer that another party can read. It notifies the client, the consultant and the contractor 7 days before the due date and on the first day late. The 7 days is a project setting. A tax invoice for a claim shows its amount, so it follows the same rule: `taxinvoice` is limited to the own organisation, and the client's finance staff enter a received invoice in their own books. The R2 certificate workflow in spec 05 is redesigned to match: the consultant and the client confirm steps and dates in the product, never amounts.
- **Payment claims, details.** The contractor records that a claim was paid. No event carries a claim amount: a consumer reads the private row under its own access. Consultant roles see bill of quantities items and quantities without rates, until the owner decides otherwise when R2 is planned. The client sees the price of a variation on its own contract (L-086, 23 December, which replaces "variations carry no money in R1"). The price lives in a CON row. Consultants learn that a price exists, never the amount, and a subcontract variation stays private to its two parties. Whether a project manager or cost consultant who acts for the client sees it, is asked when M13 is built: until then they do not.
- **Table classes.** `payment_claim` is GRT: the client side, the consultant and the raising contractor read it, no other contractor does. Its amount, its lines and every ledger derived from it (advance, retention, materials on site) are private to the contractor. Approval routing for the client and the consultant never depends on the value. A fine's amount is a GRT row for the client side and the main contractor. This supersedes §2 R7 in two cases. The claim amount, its lines and its ledgers are PRV, owned by the raising contractor, and never CON, because CON would let the client read them. A fine is not contract money, so its amount may sit in a `grt_` sibling row of its own.
- **Same sender and recipient.** When the main contractor submits for a record-only subcontractor, no transmittal to itself is created.
- **Authority visit window.** `authority_inspections` gains a window with a start and an end date beside the exact time. A booking needs one of the two. All three parties are notified at the booking, when the window opens and 3 days before it ends. The 3 days is a project setting. A held visit stays open as an overdue item until its report is attached.
- **Fines.** A fine is visible to the client with its cause, the authority, the party responsible and the amount, because it is an authority's decision and not contract money. The consultant sees the same without the amount.
- **Labour.** The client and the consultant see counts by trade and company. They hold a counts-only permission, never `man_hours:view`. ID, passport and permit data stay with the employer (L-046), or with the main contractor when the employer is record-only, and are seen by role.
- **Release order.** R1 stays first, because it is what is sold in the demo. HR with payroll and accounting keep their place after R1 as complete modules. Any item the owner names in L-061 that R1 lacks gets at least a light version in R1.

## 15. Rulings of 2026-12-22

### Parties and access

- **State of a participation.** `active` reads and writes as its roles allow. `suspended` and `ended` read only, and a write answers 403. `nominated`, `invited`, `removed` and soft-deleted participations and record-only organisations see nothing. An invited organisation accepts through its invitation link, never through a route of the project. `nominated` and `ended` (spec 01 §5.5) are not in the schema yet: the slice that adds them extends the policy and its tests in the same change. The project then answers the same 404 as a project that does not exist. The database enforces the reading side with a RESTRICTIVE policy on `record_party_grant`. Granting and revoking needs an `active` caller, and the grantee is `invited` or `active`.
- **Principal keys for roles** have the form `role:<participant uuid>:<role_key>`. There is no roles table.
- **Conditions on a role assignment** are stored as `{disciplines: "all" | [codes], locations: "all" | [LBS paths]}` and validated when the role is assigned.
- **Party type on the principal.** A permission that a type ceiling covers is refused when the type is missing, unknown or not narrowed yet. The narrowing only takes away from the ceiling of the class. It is encoded from spec 01 §3.7, and a case the spec leaves open is refused.
- **Merge order** for this family: party catalogue, record grants, permission catalogue, its follow-up, the narrowing, then the principal builder of sign-in.

- **Resource types without location or discipline** (target, built with the weather slice) declare `dimensions: 'none'` one by one, with a reason, in a list a fitness test checks. Without the declaration access is refused. The declaration never loosens a tenant, party, contract or money limit. Weather is the first: consultants, site engineers and foremen may read it.
- **One source for narrowing** (target, slice P-NARROW). What a party type loses against its class is written down once and tested against the catalogue. The checked result: claim amounts are readable by the contractor class only; no consultant type sees the contract total in R1; a tax invoice is limited to the own organisation for every class; testing laboratories and hotel operators see correspondence, documents and reports only. A host organisation's administrator roles never open claim amounts, wages, staff documents or subcontract money.

### Timers and automatic decisions

- A deemed decision is withheld when its timer fires more than 24 hours late, whatever the reason, and always when the timer was refused for lost access. The step stays open and overdue, both sides see why, and a person decides. Up to 24 hours late it is granted, with the original due date and `late_by_seconds` on the record.
- A timer that is refused for lost access is never parked for good. After 8 tries it raises an alert and is tried every hour. It is cancelled when its step closes. For this one cause it supersedes "after 8 tries it is parked as `failed`" in ADR-0014 Amendment 2.6; the timer follow-up amends the ADR. Other errors still park.

### Document numbers

- A reference is unique in a project across all series, regardless of case. Setting a pattern that can produce the text of another series is refused.
- Supersedes the second sentence above: a free code (discipline, organisation, type, project) is not compared with the fixed text of another pattern, because that refuses common patterns such as `{DISC}-{TYPE}-{SEQ:4}`. Codes are compared with codes and fixed text with fixed text. The unique index of the project refuses the remaining clashes with a clear message and consumes nothing; changing the pattern solves it.
- Different sequence scopes of one series never block each other.

### Uploads and the virus scanner (L-064)

- Every file is scanned before anyone can download it. Production does not start without a scanner. While the scanner is down, uploads wait as "being checked".
- The scanner is ClamAV in its own container on the installation's own server: no database or storage login, a hard memory limit, and outbound access to its signature source only. It stays a separate, unmodified program (GPL-2.0).
- The limits per file type of spec 01 stay, but nothing larger than the scanner can scan is accepted: the ceiling of 5 GB falls to the scanner's own limit of about 2 GB. The slice proves by measurement that a 1 GB video and a 2 GB model are scanned within the memory limit. The process refuses to start when an upload limit is above the scan limit. A password-protected file is refused with its own message.
- Content of a sealed tender bid never reaches the scanner's disk or log in clear text. How sealed files are scanned is settled in the tender slice.
- Opening a file needs the permission to view the record it belongs to. Adding one needs that and the module's own write permission.

### Processes, logs and images

- One scheduler runs every periodic job. Modules deliver a service with a run-once method and register it there.
- Relay and worker refuse any database login other than their own. A smoke test of a process proves its effect, not only that it answers.
- One module redacts URL passwords in logs, the one of #208. The keys that identify the installation on a log line are reserved.
- When a vendor image lacks a published package fix, our Dockerfile upgrades that one package in an uncached stage. An exception in `.trivyignore.yaml` is only for findings without a fix.
- Target of #208: each process registers its own sensitive values at start, and the log removes them wherever they appear. The patterns are the second layer. A value shorter than 6 characters is not registered, so production refuses a password that short.
- When a release moves the relay, the old relay stops before the new one starts. The release with the first consumer also ships the command that republishes events.
- A PR merges when every check has finished, not only the required ones. A red check that comes from `main` is fixed on `main` first.

### Approval comments

- Comments on an approval step are their own slice after the decisions slice: append-only, visible to those who see the step, and checked by the money guard. The worker amends ADR-0014 D1. Form data on a step waits for M18-2.

### A client's copy (`client/`)

- Everything that differs per client without code sits in `client/`: name, logo, theme, labels, modules switched off. The product code never imports from it directly. In the master the folder holds only its README, and the governance check enforces it.
- There is one source for "this module is off" (target of #211). Sign-in and other core modules cannot be switched off.

### Generated documents

- Target of #196 and its follow-up: the renderer uses no fallback font, a missing glyph or missing text fails the render, and it has no network access in production.

### Scanner deployment

- The official image runs unmodified and pinned by digest. Its pod is the one named exception to the shared security context in `check_helm_chart.py`, with a network policy of its own.
- A file that was skipped or cut short because of any limit is never reported as clean.

### Key store

- Production refuses to start without a managed key store, and that rule is never loosened. One adapter speaks the Vault Transit API and works with the freely licensed OpenBao on the client's own server, for sessions and person data, with separate keys and policies. AWS KMS comes later behind the same port. This supersedes the order "AWS KMS first" in ADR-0012, because each client has its own server (L-059) and nothing paid may be needed.
- The key store has its own backup, kept apart from the database backups and restored before the database, with the escrow of ADR-0019 D5. The session key is not backed up: after a restore everyone signs in again.

## 16. Rulings of 2026-12-22, second round

### Parties and access

- Removing a party revokes all its record grants and ends its reach into contract-class (CON) rows, workflow rows included. The policies check the participant's status; a membership row alone is not enough. A party that comes back starts without old grants.
- Before the payment claim module ships, a party reads grant rows only for records it holds a grant on. Record IDs of another main contractor's claims are not visible.
- Only the timer sweep may write for a party that is not active, through `markSystemWriter`. Each further system writer is added by name, with a reason and a test.
- A route whose permission depends on the record's own step uses `@AuthorisedInService`. Each such route is listed with the place that decides, and has a refusal test.
- "No discipline or location" is declared in one place, the list of #223: type, permissions and reason. A resolver that uses it still sets the owning organisation.
- The roster of named people is private to the organisation that holds the record. For a record-only employer that is the main contractor (section 14).

### Sign-in

- When ending the session at the identity provider fails, the retry entry lives encrypted in the session store and expires with the provider's session. Refresh tokens are never stored in the database.

### Events and notifications

- A record type's describer ships no later than the first event that names it.
- The feed copies named fields from a describer's answer. It never passes on an unknown field.

### Files and scanning

- Scans of large files run in the worker, not in the request, before the first client goes live. By default one large scan runs at a time.
- A migration that renames a policy cannot use the draft lane, because the generator asks a question. It is numbered in its own branch and generated again when its turn comes.

### Key store, before the first client holds real data

- The escrow-wrapped key set and the canary row of ADR-0019 D5.2 exist, a restore has been tested in the right order, and rotation commands write audit events.

## 17. Rulings of 2026-12-22, third round

### Counts of people shown to the client and the consultant

- A company with 5 or more people deployed shows its exact count. Smaller companies appear only together, as "other employers", and only when that holds 5 or more.
- Within a company, a trade with fewer than 5 people deployed goes into "other trades", which takes the next smallest trades until it holds 5. The threshold counts people deployed, not people present.
- A total on their screens is the sum of the rows shown. When people are left out, one line says so, without the number.

### Parties and records

- The only originator of a record cannot be removed from the project (GR015) until the hand-over slice exists.
- A suspended company gets 403 on every write, its own notices included. Only seats that give access count when the question is whether a company is suspended.
- "Mark all read" names the company it is for; when the session acts for another company by then, the answer is 409.

### People on site

- A manual attendance entry needs a reason, stored as declared free text and never logged.
- "Found" marks on the muster list are not recorded in R1, and the screen says that they stay on that phone.
- "Waiting on others" is a second view of `GET /v1/me/work-items`.

### Project stages

- Safety records are never blocked by the project's stage. The stage reader binds the tenant and the project, and no party.

### Reviews and signatures

- While another approval of a chain is open, a review sheet does not say that work may proceed. It names the organisation whose approval is pending.
- C and D need a comment (R-25). A sheet with code A and a comment that requires action is refused, and so is a B without any comment.
- Seals are Ed25519. A compromise is marked at once, also while the key store is down; until a new key exists, nothing is sealed. Its time can be moved earlier, never later. A retired key verifies only what was signed up to its retirement, by the database's clock.

### Processes

- A log line carries its text in `message`. With nestjs-pino a second argument lands in `context`, so the text goes into the object.
- A job that deletes files counts only, until an operator switches deletion on. After a database restore it is switched back first.

## 18. Rulings of 2026-12-22, fourth round

### Record grants and parties

- Grants change under one advisory lock per tenant and project: shared when a grant is given or taken back, exclusive when a party is removed.
- Only an appointment that is active or suspended, with a login, keeps a company's grants and counts as an originator who can act. A revoke or a removal that would leave none is refused.
- The company that must decide an open step gets its grant from one narrow function, `grant_step_reviewer_access`: always as `reviewer`, only for the open step, only for the record under decision or a declared part of it. A submit never grants the whole chain at once.
- A file of a shared record belongs to one parent record, in `grt_attachments`. It is readable only with a live grant on that parent. The uploading company, the parent, the name and the hash never change once set, and a generated file is told apart from an uploaded one.

### Drawings, submittals and markup

- The drawing register is visible to the whole project, whatever discipline or location a role is limited to. The limits hold for every write and for a download, and the grant on the revision always applies.
- A submitted revision is frozen by the database. A submittal has at most one draft revision. It may be withdrawn, but never once approved.
- Codes B, C and D need a comment. Code A with a comment that requires action is refused. A stamp binds the step, the outcome and the person, is at most 30 minutes old, and is never edited once used.
- Markup drafts belong to one company alone. The sealed copy becomes part of the revision.

### Project stages and tenders

- A project that joins under way may be opened from `appointment`, or from `design` when its consultant joining was the only move so far: forward, once, with a reason.
- A lead consultant that hosts the project opens it and marks early works only while no developer or PMC with a login is on it. A cost consultant neither may nor counts. `is_host` is set by project creation alone and never changes.
- A main contractor runs its own subcontract tenders, and only those. The client, the PMC and the consultants never learn that they exist.
- Nobody invited to a subcontract tender signs in (L-061). The main contractor's runner enters each bid received. Until the deadline a bid is shown only as received, also to the person who typed it, and a correction is a new version.

### People and staff documents

- A company with logins holds its own employees in the roster, and no other company reads them. The client and the consultant get counts by trade and company.
- A law row of the catalogue wins over the tenant's row, also when a later catalogue states it stricter or from another source. It never becomes weaker.

### Sign-in and rights

- A company without a seat left is not suspended; it has no project. A deleted company gives no access on any route.
- Rights at company level come from a closed list of company roles (`tenant_admin`, `read_only_auditor`, `organisation_admin`) and add nothing on a project route. A route without a project is refused unless it is declared as a company route.
- A login is linked to a person by one service, used by the first-administrator command and by a demo-only command that refuses to run elsewhere.
- "Meetings of mine" lists only meetings where the caller is a named attendee.

### Jobs with effects outside the database

- A job that writes a file or sends a message claims its event for a limited time, works without a transaction, and finishes only if the claim still holds. A message carries a stable identifier, so that a repeat is recognised.
- The API refuses to start in production when it cannot read the canary of its key store.

## 19. Rulings of 2026-12-22, fifth round

### Record grants

- The first point of §18 changes: grants change under one advisory lock per tenant, project and organisation. Whoever gives a grant locks the giving and the receiving organisation, in a fixed order, before it checks them. A removal locks the organisation that leaves.
- A company passes a record on through an open step only if it recorded a decision in an earlier stage. Being a candidate is not enough.

### Reviewed and stamped files

- A drawing gets one canonical copy after its upload, read the way viewers read it, with annotations and form fields drawn into the page. The viewer, the markup, the stamp and the signature all use that copy, and the review signs its hash beside the original's.
- Nothing in a source file may cover, hide or move a stamp, or change what was reviewed. Tests prove it by pixels in two renderers. A file that cannot be made safe is refused with its own code.

### Decisions and sign-in

- A service that authorises by itself logs every decision, allowed and refused, in the guard's shape, and asks the module switch as well.
- One idempotency key never answers for two companies: the acting organisation is part of the fingerprint.
- A sign-out ends our own session first and tells the identity provider afterwards.

### Signature evidence

- Evidence is written only in the acting company's own name. The request to sign stays private to that company. Other companies see who signed, for which company, when and what, never network, device or session details.

### Jobs with effects outside the database

- A failure that a retry may cure leaves the job `queued`, also on the last attempt, so that a requeue resumes it. Only a permanent failure or an expired claim ends it.

## 20. Rulings of 2026-12-22, sixth round

### Record grants

- The first point of §19 is withdrawn and the lock of §18 stands: one advisory lock per tenant and project, shared when a grant is given or taken back, exclusive when a party is removed.

### Numbers that name a company

- A project participant has a short code: 2 to 6 capitals or digits, unique in the project, one per organisation. It can change until the organisation's first number is issued in the project, and never after. Record numbers take it from there. A generated hash never stands in a number people read.

### What stays on a screen

- A drawing sheet that is open when its revision is superseded reloads as the marked copy. Its status is part of what the page keys and caches by, and the page asks again while it stays open.
- A screen merges after the API it reads from, so main never shows a page that cannot load.

### Counts of people

- Comparing two readings of a headcount can give the number of people of a small company. That is accepted, without damping: it gives a number, never a person.

### Recurring jobs

- A recurring job that deletes starts by counting only, and an operator switches deletion on. A lookup that fails stops the run, and never counts as "not found".

## 21. Rulings of 2026-12-22, seventh round

### Approvals

- Who prepared or submitted a record cannot approve it, also after it is withdrawn and started again in a new instance.
- A step hook runs in the transaction of the decision. A hook that throws rolls the decision back.
- The steps of a site blocker are stage gated like raising one: allowed in construction and in handover, so that none stays open for good.

### Shared records and their files

- A guard trigger on a child table of a shared record fires before every update of a row, without a column list and without a `WHEN`.
- A company passes on its part of a record only while it holds a grant on the record itself. It attaches a file only to a record or part that it holds and may write. The database checks both.
- The job that cleans orphaned files keeps every object marked as protected. Protected orphans are cleaned by the attachment sweeper job, under its own database role.

### Signing in again, and signatures

- A step-up asks the provider with `max_age=0`. It replaces the old session in one atomic step, never brings back a session that has ended, and never ends a provider session that a live session uses.
- The sign-in event is written to the audit chain of the tenant acted for, with its event id in a column that can be looked up. Signing accepts no other evidence. The evidence names it `eventId`.
- A signature can be verified from the database alone: the sealed envelope, the statement and the key versions are stored with it.
- Session, network and device details of a signature, the signer snapshot and the raw content shown to the signer stand in a table that only the signer's company reads. Other holders of the record verify the event, the envelope and the seal.

### Key store

- A key is marked lost only by an audited command, only while the store in use proves to be the right one, and the mark can be taken back when the key opens.
- Erasures are applied after a restore and before the API starts. A release that has no erasure command says so in the runbook.

### Meetings

- The chair of a series cannot be removed from a project before it hands its records over. After the hand-over, the right to run the series follows the originator grant. The series keeps its numbers.

## 22. Rulings of 2026-12-22, eighth round

### Counts of people

- A headcount line is shown when it holds at least five people and either one holder put all of it there or at least five remain after the largest holder's share. The rule holds for a company, a trade and the pools, and the answer never says which case applies or how many holders there are.

### Approvals

- A module that is switched off stops neither the start of the API nor the records that already run. Its routes answer `MODULE_DISABLED`.
- A step hook never calls the engine. It is told who acts and for which company.
- Who started, prepared or submitted an earlier instance of a record is stored independent of step keys, and the keys that a maker-checker rule names are permanent.
- The comment of a decision is stored with it, append only and through the money guard. The engine, not the module, enforces that an outcome needs one. Logs and audit payloads carry its hash.
- The state of a record that a company reads follows the latest revision it may read, version and time included. It learns nothing of a newer draft.
- A command on a stored draft that is not complete answers 422 and names every missing field.

### Signatures

- One step-up may back several signatures within five minutes. Each signature has a challenge of its own, used once. No signature exists without the id of its step-up event.
- Every column that a reader trusts is tied to the sealed statement or envelope by a constraint, and one server function verifies a signature from its rows.
- After an erasure a signature stays valid, with the finding `PRIVATE_DETAILS_ERASED`. A key that is lost or cannot be reached gives `indeterminate`.
- `signed_at` strictly increases along the chain of a record. A removed company keeps reading its own private rows.

### Contracts

- No route shows a consultant or the site representative of the developer an amount in the first release. The finance role of the developer reads and writes the values of contracts to which its own company is a party.
- Who sees a contract is told that a value is not shown, and never whether one exists.
- Before award only consultancy contracts are recorded, others from design when the project has early works. A route that approves or closes a contract checks the stage itself.
- A number typed by a person never blocks the automatic numbering: the next free number is taken. A typed number has no control, zero-width or direction characters.

### Drawings and files

- A drawing never leaves anything out in silence. A warning of the PDF library while a sheet is read or drawn puts a note on it, unless it is on a short list of harmless ones, each with its reason.
- A picture on a sheet may have 40 million pixels, soft masks included. A real 4 GB tablet is tried before site use; 25 million is the safer limit if it fails.
- The canonical copy of a PDF fixes the layers as the file opens and reports how many are hidden. A stream whose use is not known is refused.

### Sign-in and stages

- A call that needs a step-up waits until the dialog closes. Closing the dialog in any way cancels the sign-in and every waiting call.
- `auth.stepup.reauthenticated` is the event that a signature names. `auth.stepup.success` says that the session was raised.
- A cost consultant neither administers nor reopens a project stage.
- A valid logout token that ends no session is logged and not audited.

### Progress and people

- Only the client side, the consultants and the main contractor see the progress of the whole project. Another company sees the packages it owns.
- A date after today is refused where a report is asked for as of a day.
- A person whose current key is lost gets a new key version. Only the HR officer ends the employment of a worker.

## 23. Rulings of 2026-12-22, ninth round

### Approvals

- The stage of the project is checked by one shared function, in the guard and in every service that authorises for itself. It runs after an allow and before a replay.
- In the current cycle a maker-checker rule bars only the people who took the steps it names. From earlier cycles it also bars who submitted, and who decided a step that prepares the record. A review is not a preparation.
- The engine exports a typed service for modules (`submit`, `resubmit`, `recall`, `withdraw`, `systemWithdraw`), which runs in the transaction of the caller.
- The comment of a decision has 1 to 4,000 characters, is visible to who may read the record, and reaches the seal of a signature by its hash.
- A timer refused with `MODULE_DISABLED` has not failed: it runs again once the module is switched on.

### Submittals

- The status of a submittal comes from the engine alone. Its register opens on "waiting for us" and filters by discipline and by several states.
- A consultant's answer is the same, byte for byte, before and after the contractor starts a newer draft.

### Signatures

- `signed_at` is at most 5 seconds ahead of the database clock and at most 5 minutes behind it. The service chooses it, never the client.
- The subject of a signature exists before the signature does, and matches the sealed statement.
- To sign: step-up, then a challenge, then the commit. The service checks that the step-up event is in the audit chain. A chain conflict answers 409.

### Contracts and numbers

- A typed reference is not entered in the number register, where it could block another series. Typed and automatic numbers take the same lock, and the automatic one passes over at most 500 taken numbers.
- A PMC manages for the developer and employs nobody. It creates and changes no contract.
- A refusal of the database at commit is translated only when its constraint or hint is known. Anything else is a fault of ours and answers 500.

### Sign-in and companies

- Once the browser has been sent to the sign-in page, the prompt cannot be closed. After 15 seconds it offers another try. A dialog that asks a person to wait does not offer the same action as its main button.
- A redirected navigation that failed on our side is logged as an error and counted, since its answer is a 302.
- `principal.hostTenant` is derived by the session layer from the database at each request, never from the token or the client. When it is missing, the right is refused.

### Progress

- The project manager and the planner of the main contractor see the progress of the whole project. The same roles at another contractor see their own packages.

### Drawings

- Limits that the viewer adds to the PDF library are applied when the web app is built, and the build fails when the library no longer reads as expected. A file built to exhaust a device is a matter for the check at upload (P-SCAN).

## 24. Rulings of 2026-12-22, tenth round

### Companies and their roles

- A company role on a project membership is ignored, and the database refuses to store one there (RULINGS §15).
- A company role acts on records of the chosen company only. The one exception is the register of companies itself (`organisation:view`, `create`, `edit`), for the `tenant_admin` of the host.
- A membership never moves to another company or person. Only the operator's database role sets the mark of the host company, and that company is never deleted.
- The `organisation_admin` of a company manages its form templates. A seat on one project does not count, because a template serves all projects of the company.
- A critical form version needs a second person. The same person in another role or company is not one.

### Approvals, correction to §23

- From an earlier cycle a maker-checker rule bars who submitted it, under any step name, and who decided a step of the name the rule gives. A template cannot say which other steps prepare a record, so their deciders are not barred.

### Copies of drawings

- Each uploaded PDF of a protected record gets one canonical copy. Review, stamp and signature all name the hash of that copy, and the original stays available for download.
- The job row is GRT on the parent record, so that the reviewer can read how many layers are hidden. The answer has three states: made, still working, refused.
- What a PDF library drops without a word (a truncated or missing content stream, a missing appearance) is found when the copy is made, and the uploader is told.
- A colour profile that fails to load is a colour matter: a log line, no note on the sheet.

### Site

- A responsibility row whose company is no longer active on the project never routes a blocker. The database refuses two live rows for the same trade or work package and zone.

### Tests

- A test starts one attempt at a time when it expects each to fail. A promise that rejects before anyone listens fails the whole run.
- A test that counts up to a limit per clock minute uses `holdClockDuringEachTest`.

## 25. Rulings of 2026-12-22, eleventh round

### Drawings

- The file route takes `disposition`. `inline`, the default, needs `drawing:view`, lives a minute at most and serves only PDF, JPEG, PNG and WebP. `attachment` needs `drawing:download` within the drawing's discipline and area, and leaves an audit line.
- A shop or as-built drawing is not published before its submittal is approved. The port is closed until submittals fill it.
- Only a consultant party creates design drawings, unless `docs/product/PARTIES.md` says otherwise.
- A company that joins a project or comes back gets published drawings through an explicit, repeatable step of the originator, never by itself. Until then the detail says that a published revision exists that this company was not given.
- A suspended company never blocks a publish.

### Signing a decision

- A decision and its signature are one transaction. There is no route that signs a step without deciding it.
- Lock order: the workflow instance and the record, then the challenge, and the tenant's audit lock last.
- The minimum sign-in level comes from the template step, `pm-mfa` when the step does not say.
- A second signature by the same person on the same step and cycle is refused.
- The verifier compares the outcome, the intent, the kind and the signer's company, not only the step.

### Forms

- An idempotency record keeps the id of a version, not its document.
- The list of forms to choose from shows active companies only. An issued version stays readable whatever became of its owner.
- A save that changes nothing makes nobody the second person of a critical form.

### Contracts

- A project-management consultant records no contract or completion date in R1. A corrected date names the entry it corrects, and a terminated contract takes no new one.

## 26. Rulings of 2026-12-22, twelfth round

### Submittals

- Each file of a revision has a role in `submittal_files`, frozen when the revision leaves draft. Submit names the missing roles and refuses a file without one.
- `resolveReviewRoute` runs at submit and its result is stored: the main contractor's check, then the consultant whose discipline scope covers the submittal, otherwise the lead consultant. The person who submitted never reviews.
- A step without anybody to do it refuses the submit and names the company and the missing role. A submittal never waits for nobody.
- While a review is open the submitter sees the step, the company it waits for and since when. The outcome and the comment of a step appear outside the reviewing side only when the chain has finished or the submittal is returned. The contractor's internal check stays with the contractor.
- The review projection stores the step id, the company and the code letter. The status is read from the engine.

### The comment of a decision

- It is a column on the three decision tables. Commercial comments follow the contract policy alone, like the decision row, and an amount in them is refused.
- One function gives it its form: line breaks as LF, NFC, trimmed. What is stored is what is hashed, and stored text is never validated again.
- Something must show. Direction overrides, half surrogates and control characters other than line break and tab are refused; the marks, joiners and isolates of Arabic stay.

### Copies of drawings, addition to §24

- The copy shows what a viewer shows on the screen: every annotation that is neither Hidden nor NoView, with or without the Print flag. A print-only mark, and a mark without the Print flag that has no appearance, are left out, counted and told to the uploader.
- A dead reference that draws nothing does not refuse a file.

### Sign-in

- A read of a shared reference list signs in with the roles of the acting company and of the person's live seats, denies included.
- Lists and settings of the whole installation are changed only by the administrator of the host company.
- A route carries one kind of access. A company marker goes with a permission and nothing else.

### Contract dates

- One accepted claim extends a date once. A correction names the last entry it has seen and is refused when a newer one exists.
- A correction replaces the date of the entry it names, and the accepted days of later entries are added on top again. A correction of the first entry also replaces the original date.
- Only the employer side or the engineer of the contract records accepted time, in the database too. The contractor never does.
- Date events have their own aggregate, `contract_dates`, with the entry number as version.

## 27. Rulings of 2026-12-22, thirteenth round

### Attendance events

- The holder of a worker (`project_person.owner_org_id`) is the originator of an event. The owner of the device is an addressee only when it is neither developer nor consultant. Those two get a grant only for workers they hold themselves.
- An unresolved reference goes to the device owner, with the reference and the device and never a guess at a person.
- Presence counts are computed on read, per company and in total, without trade lines. A number that may not be shown is `null`, never zero.
- A reader sees the live count of its own workers. The numbers of other companies are those of the last full quarter of an hour, and the answer says that time. The definer sets it, never the caller.
- Nobody co-signs or decides on an event about themselves or one they typed.

### Project stages and subcontract tenders

- `project_stage` has a party ceiling. Only the developer and the PMC, or the lead consultant that hosts the project, administer a stage, and only the client's side reopens one.
- `tender_package` belongs to the main contractor alone until the owner-run tender widens it. The tenant administrator and the auditor of the client get the same answer as for an unknown id.
- No audit entry or log line holds the title or the scope label of a tender.

### Contract dates

- A correction names the first date or an accepted extension, never another correction. An extension entered by mistake is corrected to zero days, and never below.
- A contract is over when its employer or its contractor is removed from the project. A suspension does not end it.

## 28. Rulings from the fourteenth review round

### First administrator and logins

- An operator never links a login. The holder of the login accepts an invitation, and the subject comes from the verified token (ADR-0011 D7).
- An invitation for the first administrator lives 72 hours, any other 7 days. Issuing it again ends the earlier one. A wrong, expired or used invitation gets one and the same answer. The link carries its token in the fragment, so that no server log holds it.
- Demo logins are the one exception, by a command. The database refuses it unless the installation was marked a demo when it was created, and nothing sets that mark later.

### Baseline programme

- The baseline, the weights and the plan of a project have no owning company of their own. Their resolver names the main contractor's participant organisation, so that the existing own-company condition refuses every other contractor. A project without a main contractor gets a clear refusal.
- The programme is imported as CSV only in the first release.

### Keys and lists

- No new key per installation where one can be derived: a list cursor is signed with a key derived by HKDF, under a fixed and versioned label, from a key the process already holds. After a rotation an open list starts again.
- A route that hands out a file link carries `@TakesACopy()`.
- A refused write answers 403 when the caller may read the record, on a company route as well. Visibility comes from the same decision as the read.
- `@Public` stands alone: with any other route marker the start is refused.

## 29. Rulings from the fifteenth review round

### Plans and baselines

- The plan of a locked baseline never moves. It is computed with the working calendar the baseline was locked with, stored and frozen with it. A calendar changed later serves the next baseline. The S-curve reads the same stored calendar.
- A read never walks days per activity. Working days are counted once per request and looked up.

### Attendance events

- No rule picks a company by the order of its ID. Where a choice between companies is not clear from the data, nobody extra is chosen.
- A removed company receives no new grant. A suspended one keeps receiving what it is responsible for.

### Company roles

- `hr_officer` and `timekeeper_hr` become company roles, appointed by the company's own administrator. A seat on a project never opens the papers of the whole company.
- The company roles of a guest company count only while it has an appointment that is active or suspended. The host company is exempt. A new guest is appointed first and accepts, then its administrator gets the role.
- Records of people store both the holder and the employer. The check for duplicate document numbers waits for its own key and counts submitted rows only.

### Drawings and submittals

- `ParticipantService.accept` announces `participant.activated.v1` through the outbox. A consumer of document control then gives the new company the published drawings, as each originating company, once per company however often the event comes.
- Code B publishes a drawing only when resubmission actions exist and are closed. Until then code A alone publishes.
- An approval belongs to one file, by its hash.

### Timers

- The worker holds the `pm_timer` login for the timers job alone. The login reads the IDs and times of due timers and writes nothing.
- After a restore the timers stay off until the lost range is reconciled. No deemed decision fires for a time before the restore.

## 30. Rulings from the sixteenth review round

### Attendance events

- An event with no holder and no acting company is stored without any grant, because attendance is evidence for pay. It is counted in the log and in `pm.attendance.events.ungranted`. No company reads it, and it blocks no removal. The database refuses a later grant on it.
- A holder that is only invited counts as nobody, like an owner that is only invited. It has accepted nothing yet, and its invitation can still be withdrawn.
- This is the only table whose rows may lack an originator. Another exception needs a review and an entry in `ORIGINATOR_EXCEPTIONS`.
- A long list of shared records starts from the caller's own grants, never from the records of the project. Its time must not tell how many rows are hidden.
- A company that alone is responsible for records is suspended, not removed, until the hand-over of records exists.

### Timers

- A timer that needs a switched-off module steps back 15 minutes, without counting a try. It is neither given up nor in the way of others.

## 31. Rulings from the seventeenth review round

### Attendance devices

- A device suspended as `lost`, `stolen` or `compromised` is never resumed. It is revoked and registered again. Its credential counts as in the wrong hands from the moment of the suspension.
- Scans made while a device was suspended for a harmless reason stay valid after it is resumed, because they are evidence for pay. The person who suspended a device does not resume it.
- A scan the platform refuses is kept with everything needed to turn it into an event later. Reaching the bound of a device is a metric, not only a log line.

### Notices

- A suspended company still gets notices in the app about records it may read. It loses the right to act, not the right to read.
- A notice of a review step never carries the outcome, a comment, an amount or a name.

### Hand-over and removal

- After a hand-over the receiving company can do everything the originator could: run meetings and series, publish and issue drawings. A type of record moves only when it is on the list of types that may move.
- A company with an open review step is not removed before the step is reassigned.

### Links to files

- A link that downloads or shows a file lives at most 60 seconds. A link for uploading may live longer, because a slow site connection needs time before it starts.

### Roles, reassignment and recall

- Nobody gives themselves a role, on any route or command that assigns one. Giving up a role is allowed.
- A review step is reassigned only by the company it belongs to, or by the administrator of the host. The company whose record is under review never moves it.
- A record is recalled to draft only while no other company was given it. After that it is withdrawn, and a new revision is sent.

### Generated files

- Each attempt of a job that writes a file uses its own storage key. The sweep removes the files that were never recorded.
- A job that records a file made from an upload holds the upload's row until it commits, so that a removal comes before the copy or after it.

### Bids of subcontractors

- This replaces the sentence of §18 on a correction until the deadline. The runner of the main contractor types each bid received (L-061). A bid or withdrawal received before the deadline may be entered until the first opening. Entered after the deadline, it needs a reason, is audited and is listed in the opening record.
- What counts is the latest time received before the deadline, not the order of entry. No envelope version is updated in place.
- A bid received at or after the deadline is recorded and sealed, never opened and not evaluated.
- The function that writes these has an owner role of its own, limited to the tenant, the tender and the kind `subcontract`. After the first opening nothing is entered.

## 32. Rulings from the eighteenth review round

### Who may sign in

- A second exception to the rule that a company role acts on the chosen company only (§29): the host's `tenant_admin` holds `user:view`, `user:invite`, `user:suspend`, `invitation:view` and `invitation:revoke` on every company. Of another company they invite only its `organisation_admin`, who invites the rest. Nothing else of that company opens.
- The last administrator of a company who can sign in is not removed, whoever asks.

### Who sets up a project

- The host's register of projects is a company record of the host. Its `tenant_admin` creates projects and appoints companies there. A company role still adds nothing on any record of a project.
- The host's administrator seats the host's own people and the administrators of the other companies. Every other person is seated by the administrator of their own company, within the roles its class may hold, so that the client cannot place someone in the contractor's money roles (L-062). The host may always take a seat away; that company's administrators are told.
- Nobody gives or takes their own role. One exception: the host's administrator may seat themselves while they are its only active administrator, and the audit entry says so.
- The rule "give only what you hold" does not bind these two administrators within the limits above.
- Once a guest company has an administrator who has signed in, only administrators of that company invite or name further ones. The host does so only while there is none, or through the command that replaces a lost administrator, which tells the others.
- An invitation is renewed or sent to a new address by the company it belongs to. That company is told of every renewal.
- A money role is given by another administrator of the person's own company, never by the host for a guest company and never to oneself.
- Taking a single role away runs the same check of open steps as ending a seat.

### Who reads the records of a project

- Every record that one company sends to another on a project (submittals, requests for information, and what follows) is read by the client side and the main consultants through `copy` grants (L-083). They read no draft, no private note and no amount that L-062, L-086 or L-090 hides, and they never write.
- The dates of a contract in the example data are fixed. What stands around "today" moves with the day the demo is opened.

### Site blockers and pins, decided on 23 December

- The words, the impact and the days of a blocker can be edited until the first acknowledgement, and never after it, also when a reassignment has cleared it. The database holds the rule.
- The directory of a register names only the companies the reader's own company may name, and those on records it sees. Record-only and removed companies beyond that are not listed.
- A file on a blocker shows the company and the date. A closed or cancelled blocker takes no new file.
- A pin on a drawing is moved only by the company that placed it, and stands only on a published revision.
- A role that can see any amount counts as a money role (§32, "Who sets up a project"), the project manager included.

### Removal of a company from a project

- A removal needs `participant:hand_over` and `participant:remove`. The project director and the lead consultant's design manager hold both; the client's representative sees the preview only.

### Documents made from a decision

- Nothing that is only wrong for a generated document may stop a decision. A review sheet that cannot be composed ends as a failed job that somebody can see and ask for again.
- A stamp never covers anything drawn. It takes the first empty place that fits, chosen once and kept on every retry. Without one it goes on an added strip below the drawing.

### Signatures

- A signature for a review asks for the sign-in level `pm-password`. The rows of design 2.3 on money and taking-over ask for a second factor, which the identity provider must offer before those modules ship.
- A review that the demo seed shows as answered is decided under a chain version that asks for no signature. The seed never makes signature or sign-in evidence.

### Rules of the authorities

- When our facts are coarser than a rule, the answer is a question to the host, never "not needed". An entry that has a question is not settled before it is answered.
- A period whose source says only "days" is recorded as such and counted in calendar days.

## 33. Rulings from the nineteenth review round

### Marks and notes of a review (#406)

- Sealed marks and comments are read by the rule that governs the outcome and the comment of a step (§26). They are read by the company of the step, by a later reviewer of the same round once its own step is open or done, and by everybody else when the round has ended. A withdrawn round counts as ended only when a step had sent it back. The contractor's internal check never leaves the contractor. Review sheets, stamped files and signatures follow the same rule.
- A decision seals every draft of its company on the step, and never unseen. The request carries the number of marks, the number of comments and a digest of the drafts. When one is missing or different the answer is 409 and nothing is sealed. A signed decision is checked before the signature is made.
- Any current writer of the same step and company may delete a colleague's draft, with an audit entry.
- The marked copy is one per round, made when the round has ended, from released layers only and without the contractor's internal check.
- A page beyond the last one is refused when the marks are saved.

### Notes on a drawing outside a review (L-077)

- A note is not an official act. It has a permission of its own, `drawing_note:create`, for every role that works with drawings, on all sides, and not for a role that only reads.
- A note is private to its author's company. Sharing makes a copy that nobody can change, for everybody who holds the drawing. A note stays on its revision.

### Dates of a submittal (L-083)

- The days of the consultant begin when the submittal reaches it, not when it is sent. The contractor's own check does not use them up.
- A due date on a day off moves to the next working day of the project's calendar. The date for a resubmission lies within 180 days, is signed with the decision and does not change afterwards.
- A submittal never gets an answer because time has passed. A date reminds and escalates, nothing else.

### Documents and email (L-083)

- A document leaves by email only when a person sends it to the recorded contact of a subcontractor, and never with a priced file. The sending is logged.

### Minutes and actions of a meeting (L-083, plan in #411)

- The order is: draft, items and issue for comment; then the actions; then comments, approval, the PDF, and the latest minutes for a company that joins later.
- Issued minutes name the office staff who attended to every company that reads them. For a company without a login only the company is named.
- An action names the responsible company, and a person only inside that company; its due date; the company that checks it and the day of the check. It is open, reported done, accepted, or sent back with a reason. Not done on the day of the check, it is overdue for both sides and waits in My Work of both.
- Nothing accepts itself: approval of minutes is a person's act until the engine has a guard for open comments.

### Payment claims, status only (L-062, #477)

- A draft claim stays inside the contractor. The client and the consultants see a claim from the moment it is submitted: stage, holder, due date and delay, never an amount.
- The list shows unpaid claims first and says when it is cut. A claim the reminder job cannot act for never holds up the ones behind it.

### Containers

- The renderer runs as uid and gid 1001 by number, a second exception beside the virus scanner, because its image names its user. An installation on OpenShift sets both `podSecurityContext` values to `null`: an empty map does not work, because Helm merges maps.

### The demo

- What a party must not see is not in a file that its pages load, not only absent from the screen.

## 34. The reference of construction rules (#416, 2027-01-01)

1. **Entries of one emirate.** An entry that holds for one emirate belongs to it, also when it stands in the federal part: FED-FIRE-060 to 069 to Dubai, FED-FIRE-071, 072 and 196 to Abu Dhabi. What FED-FIRE-063 repeats of the federal code (special stairs, single stairs, travel distance) stands by itself in FED-FIRE-107, 114 and 120, and a project elsewhere is shown those. For a project elsewhere it is shown only as what another emirate says.
2. **Off until permission is recorded.** The reference is the owner's own research and is public (L-072). That does not settle ADR-0008 H1: the routes stay behind a module switch that is off by default, and an installation switches it on only when the written permission that H1 asks for is recorded.
3. **A project without an emirate** is searched in the federal rules only, unless the question names an emirate. The answer then says that the emirate of the project is not recorded and that the rules must be confirmed. It never says that a rule belongs to "another emirate" when the emirate of the project is unknown.

## 35. Hand-over in two stages (#348, 2027-01-01)

1. **First stage.** Drawings and submittals of a company that leaves reach the receiving company read-only. This is accepted as a first stage of §31 "Hand-over and removal", because without it the receiver would not see them at all. The host is told so before it confirms, and also that submittals are then not shared with companies that join later. Nothing is stored in a way that the second stage has to repair.
2. **Second stage.** The receiver revises, publishes, issues and answers, and companies that join later get their share. It is the next slice of the lane, and no installation goes to a client without it.
