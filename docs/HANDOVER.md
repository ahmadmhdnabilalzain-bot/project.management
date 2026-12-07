# Handover

**Last updated:** 2026-12-07, night. Merged since the last update: #53, #68, #71, #74, #78, #79, #80. The owner gave four new instructions (L-045 to L-048): who buys the app and how UAE projects run, staff documents with a PRO hand-off and an org chart, every aspect of the project including incidents and equipment hire, and the AI's two sides (review hints and an assistant). Six research files landed with them. The owner asked for maximum parallelism (10 to 20 sub-sessions). Leading session: `session_01VEtrwmMHAftPqPrYpHp3np`.

This page lets a fresh Claude account resume with no other context. It follows
SBAR (Situation, Background, Assessment, Recommendation), the handoff format
clinical teams use so nothing is lost between shifts. Keep it short and current.
History belongs in git and the ledger, not here.

## Situation

- **Product decided:** a UAE construction project-management platform, meant to be the only tool a site needs. It is multi-tenant SaaS for developers, consultants, contractors and subcontractors (L-014 to L-026). The owner's blueprint is in `docs/product/source/`, and the vision, release plan (R1–R5) and upgrades are in `docs/product/`.
- **Phases:** Phase 0 is done. Phase 1 (specs) is in its last step, the spec-edit pass. Phase 2 (architecture) and Phase 3 (platform core, started early per L-034) run in parallel. See `docs/ROADMAP.md`.
- **Merged today:**
  - specs 01–07, the traceability matrix and its sync check;
  - the monorepo foundation, the web shell (#23), API hardening rounds 1 and 2 (#18, #32);
  - the glossary with C-1 to C-34 (#20, #30), the permission catalogue (#22), the integration map with G-01 to G-52 (#24);
  - spec rulings (#16, #25);
  - ADR-0009 AWS hosting (#15, #26), and ADR-0010 devices, kiosks and QR, amended with the owner's rulings (#14);
  - the threat model with D-01 to D-16 and the QR rulings (#19, #28);
  - leader governance PRs (#21, #31);
  - the spec-edit pass for specs 01, 03 and 07 (#40, #35, #36), each after an independent review.
  - spec-edit 02, 04 and 05 (#34, #37, #38), CI security jobs (#27), the government progress-report research (#33), and the owner answers with `docs/security/government-compliance.md` (#46).
- **Owner answers, 2026-12-07** (ledger L-030 to L-034):
  - Government entities such as RTA and DEWA are likely clients (L-030).
  - No single cloud. Demos run on Render and Neon, and each signed client gets its own hosting (L-031). ADR-0012 replaces AWS-only hosting, and the demo environment replaces AWS staging.
  - Labourers report hazards through their foreman. There is no kiosk hazard reporting (L-032).
  - Drawings opened from a QR code show only to authorised roles. There is no anonymous drawing page (L-033).
  - Speed first: keep the worker capacity full (L-034).
  - Question e (occupant defect reporting) was not understood. It is re-asked in plain words below.
- **Owner instructions, late 2026-12-07** (ledger L-035 to L-040):
  - Open 10 to 20 remote sub-sessions at once; in-process agents come on top (L-035 to L-037).
  - Every project party has its own dashboard showing only what relates to it, and financial matters are separate (L-038). The owner listed about 20 party types in four tiers, from client, PMC, PQS and escrow bank to labs, TPI, CxA, authorities and the FM operator.
  - Subcontract money is hidden from the consultant and the client (no view of the main contractor's margin), but subcontractor delays reach both (L-039).
  - Authorities never log in. The main contractor uploads their permits, NOCs and certificates, which are handover prerequisites. The owner's permission tiers are Ownership, Consultancy, Execution and Verification, with PMC and PQS in Ownership (L-040).
- **Owner instruction L-041, late 2026-12-07:** everything about a project lives in the app, so nobody needs email or calls. The leader fills the gaps through a gap analysis (upgrades U-38 onwards).
  - Demo entry for selling (demo profile only): type a project name, pick a party, a company and a role, then enter as a synthetic persona.
  - Role dashboards show everything related to the person, including cross-party blockers (a ceiling not ready blocks a subcontractor's CCTV install).
  - Review chain: submitter with company stamp, then main contractor, then consultant, with markups and review codes. "Approved with comments" turns each comment into an action for the submitter, and resubmission is blocked until every action is closed with a justification. The same engine handles drawings, specifications, BOQs and material submittals.
  - AI hints on drawings for uploaders and reviewers, hints only. The owner proposes Claude Fable 5.2.
  - In-app chat, inspections and meetings shown to those involved, and client remote oversight (progress, issues, handover countdown, timeline adherence, delay alerts against the baseline).
- **Owner answers, late 2026-12-07** (ledger L-042 to L-044):
  - Scope ends at handover. There are no rentals, residents or facility-management features (L-042). The unit QR and every occupant-defect item leave the specs and ADR-0010. The FM operator is at most a named recipient of handover documents. Whether the close-out after the taking-over certificate stays (defects liability period, final account, last retention, bond return) is question l.
  - The host of a project is the consultant (including a PMC) or the project owner (L-043). Contractors and the other parties are guests and never host. Who runs the servers is question g, narrowed.
  - Parties are derived from how UAE construction projects run, start to handover, for residential, industrial and commercial projects (L-044). Question h is now the leader's: research `docs/product/research/uae-project-lifecycle.md` feeds PARTIES.md and the R1 party scope.
  - Leader decision on R1 parties, from the research (L-044):
    - Login in R1: developer, PMC, PQS, lead consultant, supervision consultant, design sub-consultants the lead consultant invites, enabling contractor, main contractor (also EPC and design-and-build), and nominated and domestic subcontractors.
    - Record-only in R1 (another party uploads their documents): testing laboratories and TPI agencies (login from R2), authorities, master developer, insurer and broker, bonding bank, and escrow bank (owner question i).
    - Later releases: supplier, manpower agency and commissioning agent. The FM operator stays a record-only recipient of handover documents (L-042).
    - Out of scope for now: process licensor, project-finance lender, dispute board and legal counsel.
    - The catalogue gains: master developer, a contractor-appointed designer (Yellow Book and design-and-build), a contract-form attribute that decides who acts as the Engineer, landscape, interior, traffic and surveying specialisms, insurer, broker and bonding bank as record-only, a hotel operator (later), and authority kinds for roads, SIRA and the land department.
- **Owner instructions, night 2026-12-07** (ledger L-045 to L-048):
  - The customer and host is the investor (owner and developer are one party type) or a consultant. The owner may appoint a main and an MEP consultant, and a main and an MEP contractor, directly. Each entity has its own document controller and finance staff (L-045).
  - Authority inspections have dates and uploaded reports visible to all. The owner dashboard shows progress against handover, issues, delays by cause, the latest minutes, deviations, variations, inspections and the owner's approvals. Variations, deviations and EOT move to R1 (L-045).
  - Staff and company documents for every party, private to the employer, with expiry alerts, share with PRO and a project org chart, in the demo (L-046).
  - Incidents, finance, HR, inventory, purchasing, logistics and equipment hire are in scope; the leader keeps brainstorming (L-047). Upgrades U-61 to U-99 are proposed in `docs/product/research/coverage-l014-l047-and-brainstorm.md`.
  - AI: review hints with retrieved code citations only, released per check class by measured accuracy, private to the receiving organisation; a read-only assistant that runs as the asking user and answers only from records (L-048, ADR-0008 Amendment 2).
  - L-049: the assistant is a chat widget on every screen for every party; unit sales are out of scope; no post-handover phase for now (question l closed); the tender stage (issue to bidders, sealed bids, comparison, award) is in R1.
  - L-050: every material sample is a submittal with photos as submitted and as approved; approved samples show on the client's side; a mismatch found on site becomes a deviation or NCR.
  - Research: `docs/product/research/uae-g10-project-organisation.md`, `uae-approvals-and-inspections.md`, `uae-owner-oversight-variations-delays.md`, `uae-staff-and-company-documents.md`, `ai-code-corpus-and-drawing-checks.md`.
- **Leader decisions today, beyond those already in the documents:**
  - Demo: region Frankfurt on Render and Neon, synthetic data only, a permanent demo banner, and a validated `DEPLOYMENT_PROFILE` (local, demo, production). Demo object storage is an S3-compatible bucket (Cloudflare R2), and demo email goes to a sandbox only.
  - Neon roles are created with SQL, never in the console. Console roles join `neon_superuser`, which bypasses RLS. A check asserts `rolbypassrls = false`.
  - Client production is portable: containers, PostgreSQL 16+ with RLS, an S3 API with object lock, OIDC, Valkey, SMTP and a key-management port. It ships as a Helm chart that runs under OpenShift's restricted profile, plus OpenTofu per cloud when needed. AWS stays the reference target.
  - ADR-0011 (backend-for-frontend) review rulings:
    - provider-neutral key, secret and session-store ports;
    - one wrapped data key per key id, stored in Postgres;
    - audit events and rate limits on every auth endpoint;
    - at most 5 sessions per user, with a device list;
    - server-to-server Keycloak logout;
    - a separate Valkey instance for sessions in client production.
  - CI security (#27): third-party dev-stack images are scanned by `image-scan-dev-stack`, which is informational. Its findings go to code scanning, and it is never a required check, because those images never ship and only clear when upstream rebuilds. The blocking `image-scan` job is reserved for our own images: HIGH and CRITICAL with `ignore-unfixed`, and exceptions only as `.trivyignore.yaml` entries with a statement and an expiry of 30 days or less.
  - Tenancy (provisional, being recorded as ADR-0005 Amendment 1): organisations and users are tenant-scoped rows linked to one global identity-provider identity. There are no global tables and no database reads across tenants. Spec 01 §4.2 and §4.5 are being edited to match.
  - Policy: a new condition A9 "own crew" for foreman templates fails closed until crews exist (spec 06, R2). Party ceilings and the (T) and (G) scope marks are enforced. There is no `POLICY_DENIED` problem code.
  - Attendance: toolbox-talk attendance recorded by the presenter is `presenter_asserted` and needs no co-sign. Only `source = manual` site attendance needs a supervisor co-sign. A minimal worker deployment record moves to R2 because R2 kiosk sign-on needs it (listed as a release change for the owner's sign-off).
  - Audit log: append-only triggers block UPDATE, DELETE and TRUNCATE for every role, including a superuser in replica mode. All hashed values are canonicalised (lowercase UUIDs, whole milliseconds, compressed IPv6).

  - Identity discovery (ADR-0005 Amendment 1, ADR-0011): a narrow `identity_tenant(identity_id, tenant_id)` index owned by `pm_migrator`. It is written only by a SECURITY DEFINER function using the transaction's tenant, and read only through `tenants_for_identity()`, which returns tenant ids. The tenant registry and this index are the only global tables. The session holds `identityId`, `activeTenantId` and that tenant's `userId`.
  - Errors: an id in the URL path that is missing or hidden returns 404 `NOT_FOUND`; an id in the request body returns 422 `REFERENCE_INVALID`. The stale-version code is `STALE_VERSION`. Auth uses the existing `UNAUTHORIZED`.
  - Party scope: table classes TEN, WSH, GRT and PRV. Grant rows are readable within the project (WSH) and written only through SECURITY DEFINER functions that check the owner or originator grant. A JV is an organisation of type `jv`, and its staff act as the JV organisation.
  - Party ceilings: default grants must fit the party ceiling, with the §3.3.1 baseline implicit. Spec 01 reconciles the 51 remaining violations (PR #45).
  - Project hierarchy: codes are uppercase-normalised, unique per parent, depth 32 at most. Subtree queries use `starts_with`, never `LIKE`, because it is leakproof under RLS.
  - ADR-0011: refresh successes are not audited (volume) but failures are. Data keys are created pooler-safe with a partial unique index and `ON CONFLICT`.
  - Demo database: no startup parameters through the Neon pooler. Statement timeouts are set per role and per transaction.

  - Party model v2 (L-038 to L-040), briefed to the party-catalogue session:
    - the existing five party ids become party classes that carry the ceiling. New classes are added only where no ceiling fits;
    - each party type maps to one class and one owner tier, and may only narrow the class ceiling;
    - party type lives on `participant` (per project). One organisation may hold several participant rows on a project;
    - commercial records are contract-scoped (new table class `CON`, a `contract_party` membership table written only through a SECURITY DEFINER function). Site status stays project-visible (WSH). Records with both time and money are split;
    - one dashboard engine: the default dashboard per party type is filtered by effective permissions, and a project picker at login lists projects across tenants;
    - authorities are record-only parties; the escrow bank's access is owner question i.
  - The policy service evaluates ceilings by party class from generated data, with an empty narrowing table, so the v2 spec edit needs no code change.
  - Problem code `REFERENCE_INVALID` (422) is in `@pm/contracts` (API core). Attachments uses the same key, value and title.
  - L-041 rulings:
    - The demo persona entry exists only when `DEPLOYMENT_PROFILE=demo`. The server refuses it elsewhere, and the production config validator refuses to start with it set. Each typed project name gets a per-visitor sandbox that is rate-limited, capped and expiring, with fictional company names only.
    - Chat is not a formal contract notice, instruction or approval. A chat message can be converted into a formal record. Who may message whom is a policy rule that fails closed (owner question j).
    - AI hints are opt-in per tenant and per project and off by default, with a data-classification gate, behind an `AiReviewPort`. They are never part of the record unless a human adopts one.
    - Model facts checked against Anthropic's current reference: `claude-fable-5-2` has a 1M-token context, costs $8 in and $40 out per million tokens, takes images and PDFs, requires 30-day retention, and its `inference_geo` is global or US only. No UAE inference region was found (owner question k).
  - ADR review rulings for #59 to #63:
    - Every ADR that reads records must apply the coming CON class (L-039): notifications, search, document generation and exports.
    - Search may use one registered SECURITY DEFINER candidate function (ids and rank only, tenant read from the transaction setting, rendering under RLS as `pm_app`). It is the only exception to FORCE RLS, listed in the fitness registry and covered by mutation tests.
    - CON records stay out of the search index until the CON policy lands.
    - Observability names every `pm.*` attribute key explicitly.
    - `MANDATORY_CLASS_LOCKED` (422) is accepted.

## Background

- **Owner model:** the owner gives business direction only. The leading Claude session makes all technical decisions, delegates to Haiku and Sonnet workers (at most 20 in parallel per L-029, kept full per L-034, checked about every 5 minutes), and reviews and merges green PRs without asking. Full rules: `CLAUDE.md` and `docs/LEDGER.md`.
- **Key product rules:**
  - R1 serves contractor, consultant and developer approval loops (L-023).
  - Weekly site meetings (L-024) and a live progress report in government formats (L-025) are in R1.
  - Access is role-based (RBAC) plus context-based (ABAC) for all site staff except labourers (L-026).
  - Attachments go on every record (L-016).
  - A Claude helper agent comes later (L-017).
  - The code is proprietary (L-021).
- **Architecture:**
  - ADR-0004: TypeScript modular monolith (NestJS/Fastify, Postgres with RLS, Drizzle, BullMQ/Valkey, S3, Keycloak, React/Vite, Expo).
  - ADR-0005: tenancy, RBAC+ABAC, UAE residency.
  - ADR-0006: regulatory rule packs.
  - ADR-0007: attachments pipeline.
  - ADR-0008: AI boundary.
  - ADR-0009: AWS me-central-1 hosting, now the reference target only. ADR-0012 (in progress) makes hosting portable: demos on Render and Neon, production per client (L-031).
  - ADR-0010: site devices, kiosks and QR, amended with L-032 and L-033.
  - Security baseline and threats: `docs/security/threat-model.md`.
- **CI:** 8 jobs run on every PR (`markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test`, `build`), with no path filters. The ruleset requires the first four. Adding the four code jobs is an open owner action. Run everything locally with `make check`.
- **Environment quirks:**
  - The `one-shot-prompting` plugin's hook blocks any Bash command containing the words "secret" or "credentials" (a regex precedence bug). Write file contents with the Write and Edit tools.
  - The GitHub proxy refuses branch-protection and branch-deletion API calls. The owner's local session does these instead (L-027).
  - Some government sites return 403 or 404 to cloud fetches. The owner's local session has a real browser for them.
  - A worker session can push only to its configured outcome branch. For a follow-up, restart that same branch from `origin/main`; `--force-with-lease` is fine once its PR is merged.
  - Worker containers cannot spawn `turbo`, so workers run the package checks one by one. CI is the authority.
  - The platform caps concurrent cloud sessions (about 8 on this account). A refused start leaves the session pending until it is messaged again. Use in-process Agent-tool workers with `isolation: worktree` for the rest (L-034).
  - This container has no Docker, so integration tests (Testcontainers) run only in CI.
  - Since #49, secret-scan covers only the PR's own commits (`BASE..HEAD`) on pull requests, and full history on pushes to main.
  - Archive a remote session once its PR has merged, to free platform capacity; `unarchive_session` brings it back for a follow-up.
- **Tooling (L-009):**
  - Agent tool (`model: haiku|sonnet`) for in-checkout workers and independent reviewers.
  - `create_session`, `send_message` and `list_sessions children:true` for remote worker sessions.
  - Skills: `platform-skills:github-actions` and `platform-skills:zizmor` for CI; `doc-authoring-skills:write-adr`; `soundcheck:*` and `backend-design:*` for security and backend; `ui-consistency:*` and `web-vitals-auditor:*` for frontend; `claude-api` for the AI phase.
  - Playwright MCP for end-to-end checks.
  - The owner's local Claude session (L-027) can browse official sites and change repo settings. Brief it like a worker, ask for its output as a PR, and give it the exact settings to change.
    - Rule #1 of every brief (L-028): the session drives the browser and `gh` itself and never asks the owner to click or browse.
    - Give it settings changes as `gh api` calls with JSON payload files, because its plugin hook blocks shell commands containing "secret".
  - Review recipe:
    - Specs: a mechanical BP-coverage script plus a template-heading diff, then one Sonnet reviewer agent per spec, which spot-checks 4 regulatory claims against official sources.
    - Code and ADRs: one Sonnet reviewer agent per PR, with mutation checks.

    Blocking findings go back to the worker with `send_message`.

## Assessment

- **Risks:**
  - **Scope.** This is effectively Procore, Aconex, Primavera reporting and a construction ERP in one, a multi-year build. We ship R1 to a pilot first (Phase 6).
  - **Government clients (L-030).** `docs/security/government-compliance.md` lists 25 requirements (GOV-01 to GOV-25). Only 11 have a verified core, and several primary texts sit behind blocked or request-only pages (the DESC ISR, the UAE IA Standard, the Abu Dhabi standards now under DGE). Top impacts:
    - in-country DR for a government pilot;
    - our position under the DESC CSP standard;
    - a tenant data-classification label mapped to the Dubai levels;
    - a supplier security pack;
    - earlier UAE PASS onboarding.
    Counsel questions are listed in the document.
  - **Hosting per client (L-031).** Each client deployment is an operations job: install, monitoring, backups, upgrades and support access. Who operates and pays for it is open (owner question g). The code stays portable, so any answer works.
  - **Cloud session cap.** The platform refuses to start more than about 8 to 10 cloud sessions at once on this account. A refused session stays pending until it is messaged again; the attachments session `session_01VEtrwjA6fEZcvmEoh81E4S` is pending this way. The leader fills the rest of the L-029 capacity with in-process workers in git worktrees. Their work lands one PR at a time through the leader branch, which is slower to merge.
  - **The government progress report (L-025)** has no owner template. Research PR #33 (owner's local session) is a draft. The report profile shows "template pending" until a format is verified.
  - **Payroll/WPS and VAT/corporate-tax engines** need verified rule packs (ADR-0006) and professional review before go-live (D-13).
  - **AI data residency** (ADR-0008) must be settled before the AI phase.
  - **PDPL erasure versus the 10-year audit log** (D-14). The audit log keeps identifiers and hashes only. Counsel must confirm.
  - **Web end-to-end and accessibility checks are not in CI yet.** They run locally until the demo environment exists. Route-level code splitting is being built now (the bundle is 171 KB of a 200 KB budget).
- **Open owner actions:**
  1. In the local session, add `lint`, `typecheck`, `test` and `build` to the `main-protection` ruleset's required checks, keeping the existing four. The CI security checks follow once stable.
  2. Optionally, fix the plugin hook regex. Its current pattern also matches commands that only mention the words, not files.
  3. Business questions still open:
     - g. Hosting, narrowed by your answer that the host is the consultant or the project owner: who runs the servers? If the host's own IT runs the database, its staff could technically read the main contractor's subcontract prices that the app hides from them (L-039). Proposal: we run each host's environment in a UAE data centre, the host pays and owns the data, and no project party gets database access. A host that must run it itself (for example a government client) accepts that risk in its contract.
     - i. Should the escrow bank log in to see milestone certificates (read-only), or does the developer upload the bank's release confirmations, the way the main contractor does for authorities?
     - j. In-app chat: who may message whom? Proposal: direct messages between people on the same project whose companies share a contract or a supervision link (for example subcontractor and main contractor, main contractor and consultant, consultant and client), plus project group channels. A subcontractor would not message the client directly unless the main contractor allows it.
     - k. AI hints on drawings: the AI model you named runs in global or US data centres; we found no UAE option. May a client's drawings be sent there for hints if that client switches it on? Proposal: off by default, each client opts in per project, and government clients stay off unless they approve in writing.
     - l. After handover, the contractor usually stays responsible for about a year (the defects liability period). The developer's or consultant's team reports defects and the contractor fixes them; at the end come the final account, the last retention payment and the return of the performance bond. Your blueprint (§15.4) lists these. Keep them in the app, logged only by the developer's and consultant's teams, or end the project at handover? Proposal: keep them, because money and bonds stay open until then.
     - m. Nominated subcontractors: the client picks them, and under FIDIC-style contracts the client usually pays their actual price plus an agreed percentage, so it sees their price. Should the client and consultant see a nominated subcontractor's contract value and payments, or should they stay hidden like any other subcontract (L-039)? Until you decide, they stay hidden.
  4. When the demo environment is ready: a Render account, a Neon account and a Cloudflare account, each with billing. An agent follows the runbook; the owner only creates the accounts.
  5. Soon: sign off the R1 scope after the spec-edit pass (the Phase 1 exit criterion), including G-24 (back-charges in R1).
  6. For the local session: verify the blocked government pages listed in section 6 of `docs/security/government-compliance.md` and section 7 of `docs/research/hosting-provider-matrix.md`.

## Recommendation

1. Landing plan. In-process slices land through the leader branch one PR at a time, each after its independent review:
   - #52 (ledger L-035 to L-041, this handover, ADR-0012 and ADR-0013);
   - web frame plus demo deployment (`wip/p3-web-demo`), together with the Helm chart (`wip/helm-chart`) and a `helm-check` CI job;
   - API core (`wip/p3-api-core` e1c611b, migrations 0001 to 0003);
   - the policy service (`wip/p3-policy-service` 5b38375, independent re-review running);
   - outbox slice 1 (`wip/p3-outbox`), renumbered to 0004, dropping its own `projects` unique constraint.
   Remote sessions open their own PRs in parallel and merge on green after review. After a workflow change on main, every open PR must merge main and push, because a rerun reuses the old workflow file.
   The party catalogue (#62) comes first among the spec changes. The spec 02–07 follow-ups are dispatched from its impact list and from the L-041 gap analysis.
2. ADR order: 0011 is merged (#29). 0012 and 0013 land in #52, then 0014 (#43), then 0015 to 0018 (#59, #63, #60, #61; all FIX), 0019 (backup, pending) and 0020 (chat, new). The governance check keeps numbers sequential, so each ADR PR stays a draft until its predecessor is on main.
3. Spec-edit pass: merge 02, 04, 05 and 06 when their review fixes are green, then the spec 01 catalogue follow-up. Then ask the owner to sign off R1, including G-24 and the minimal deployment record in R2, and record it.
4. When #27 is green with the image bumps, merge it. Then add its new checks and the code checks to the ruleset (owner action 1).
5. Threat-model wording follow-ups from ADR-0012:
   - T-32 and ST-20 become a deployment-region check on the target;
   - the §2 provider-IAM row and the V12 row point to ADR-0012;
   - add the demo-profile item and the direct-API-access item;
   - D-09 and ST-25 say "WORM store".
6. Government follow-ups from GOV-01 to GOV-25, after the owner's local session verifies the blocked pages:
   - a data-classification ADR mapping S1–S4 to the Dubai levels;
   - "no secondary use of tenant data" in ADR-0005 and ADR-0008;
   - a supplier security pack;
   - UAE PASS earlier in the plan;
   - an ISO/IEC 27001 plan.
7. Next wave after the current one:
   - the attachments pipeline (ADR-0007, D-16);
   - the outbox implementation (after ADR-0013);
   - the API auth-session module and the web auth swap (after ADR-0011);
   - the approval-engine ADR;
   - a CI image-build and scan job for our own images;
   - the Helm chart.

## Active work

| Item | Owner (model) | Branch / PR | Status |
| --- | --- | --- | --- |
| Specs, foundation, glossary, catalogue, integration map, ADR-0009 to ADR-0011, threat model, API hardening, web shell, spec-edit 01–05 and 07, CI security, research (progress report, rule-pack sources, UAE PASS), governance, scoped secret scan, thin events | worker sessions | PRs #3–#38, #40, #45, #46, #49, #50, #56, #57, #29 | merged |
| Spec-edit 06 | session `session_01VEtrwmaKVHHV8GifFnu1tJ` (Sonnet) | PR #39 | merged |
| Spec 03 corrections from the research | session `session_01VEtrwkK2xAxuoeDg4txExz` (Sonnet) | PR #51 | MERGE; told to merge main |
| Web end-to-end and accessibility in CI | session `session_01VEtrwkzfg6SpkZa1FqEhHG` (Sonnet) | PR #48 | MERGE; told to merge main |
| Threat-model wording follow-ups, part 1 | session `session_01VEtrwk2pdM7rnX5zNM5ADj` (Sonnet) | PR #54 | MERGE; told to merge main |
| Data classification and supplier security pack | session `session_01VEtrwkLjQQnbTcE4Tus4pP` (Sonnet) | PR #53 | FIX in progress, then merge main |
| API redaction, rls-no-policy rule, test splits | session `session_01VEtrwitjvb1Lx3zykshf5q` (Sonnet) | PR #55 | FIX in progress, then merge main |
| Attachments storage slice 1 | session `session_01VEtrwjA6fEZcvmEoh81E4S` (Sonnet) | PR #58 | FIX in progress, then merge main |
| ADR-0005 and ADR-0007 amendments | session `session_01VEtrwj29vJYUWxvsMwKWH9` (Sonnet) | PR #42 | FIX: two wording gaps |
| `@pm/rules` rule-pack engine | session `session_01VEtrwnjYtYpB9ML2z8Jw6e` (Sonnet) | PR #44 | FIX: README and ADR-0006 statements |
| ADR-0014 approval and workflow engine | session `session_01VEtrwnnE8D5hXz8EhfBbBK` (Sonnet) | PR #43 | draft until ADR-0013 is on main (#52) |
| CI follow-ups (gating, docs, helm-check job) | session `session_01VEtrwjeestrMgp9txJ3J9y` (Sonnet) | next PR | to brief |
| Party catalogue v2, appointments, dashboards, contract scope (L-038 to L-040) | session `session_01VEtrwnoHdUL2YgHqpwwyom` (Sonnet) | PR #62 | FIX: add_contract_party caller checks, CON WITH CHECK, NSC money hidden by default, no money columns on WSH, NCR cost split, generator §3.4.5 boundary |
| UAE project lifecycle research: stages, approvals and parties for residential, industrial and commercial projects, start to handover (L-044) | in-process worker (Sonnet) | `docs/product/research/uae-project-lifecycle.md` | landed in #52; catalogue follow-ups sent to #62 |
| ADR-0015 notifications and My Work inbox | session `session_01VEtrwihVkivsJKpZ5rBg7Y` (Sonnet) | PR #59 | FIX: CON scope, rebase |
| ADR-0016 search | session `session_01VEtrwnHunuwQJC82cBC5kv` (Sonnet) | PR #63 | FIX: definer conditions, grants, CON |
| ADR-0017 document generation and exports | session `session_01VEtrwnQTSJpnrk2RH17LNL` (Sonnet) | PR #60 | FIX: CON scope, rebase |
| ADR-0018 observability | session `session_01VEtrwkv66nLFphwfT4yJNb` (Sonnet) | PR #61 | FIX: route regex, redaction spike, explicit keys |
| ADR-0019 backup, DR and data lifecycle | session `session_01VEtrwmRh5VpXbgxgV1HHcD` (Sonnet) | new PR | pending; re-messaged with the L-041 addendum |
| API conventions (pagination, idempotency, concurrency, errors, 422 business rules) | session `session_01VEtrwn3mypyHEAzTyeDdya` (Sonnet) | new PR | pending; re-messaged with the L-041 addendum |
| Design: document control, review chain and resubmission gate (spec 02 R1, L-041) | session `session_01VEtrwk54pd4AnLQM4afvBN` (Sonnet) | new PR | pending; re-messaged with the L-041 addendum |
| Design: site meetings, daily logs and the cross-party blocker register (spec 03 R1) | session `session_01VEtrwikhzT58HehHcArVmw` (Sonnet) | new PR | pending; re-messaged |
| Design: quality, inspection booking, WIR, NCR, snagging (spec 04 R1) | session `session_01VEtrwjKd8zJvU83akfUrHH` (Sonnet) | new PR | pending; re-messaged |
| Design: live progress report, baseline and delay alerts (U-16, L-025, L-041) | session `session_01VEtrwnAoA4n3j6tFPr1RZq` (Sonnet) | new PR | pending; re-messaged |
| Design: basic forms builder (U-07) | session `session_01VEtrwjtULN42h4ajesg7Zo` (Sonnet) | new PR | pending; re-messaged |
| Design: dashboards, role and client oversight (U-10, L-038, L-041) | session `session_01VEtrwo5WCYxwJiCT63EXAe` (Sonnet) | new PR | pending; re-messaged with the catalogue |
| Design: digital signatures and company stamps (U-14 R1, L-041) | session `session_01VEtrwnY4q47VCvMbfTHmP2` (Sonnet) | new PR | pending; re-messaged |
| Design: tenant onboarding and host admin | session `session_01VEtrwkeqaFwJmY2uNBRin3` (Sonnet) | new PR | pending; re-messaged |
| L-041 gap analysis, upgrades U-38 onwards | session `session_01VEtrwnsSAjfgaanb9yip84` (Sonnet) | `claude/p1-l041-gap-analysis` | pending (platform cap) |
| Design: demo persona entry and seeded demo project (L-041) | session `session_01VEtrwnUAg65n4QcqRCVyg2` (Sonnet) | `claude/p3-demo-persona-entry` | pending (platform cap) |
| ADR-0020 in-app chat (L-041) | session `session_01VEtrwnpATZVNUBWmZfQWrf` (Sonnet) | `claude/p3-adr-0020-chat` | pending (platform cap) |
| ADR-0008 amendment: AI review hints (L-041) | session `session_01VEtrwjQg16caA4hH67EsBZ` (Sonnet) | `claude/p3-adr-0008-ai-review-hints` | pending (platform cap) |
| API core: tenancy, identity index, audit log, project structure | in-process worker and reviewer (Sonnet) | `wip/p3-api-core` | e1c611b; ready to land |
| Policy service | in-process worker and reviewer (Sonnet) | `wip/p3-policy-service` | 5b38375 (fail-closed A3 and A4, global guard); independent re-review running |
| Outbox slice 1 | in-process worker and reviewer (Sonnet) | `wip/p3-outbox` | bcc9327 MERGE; renumber to 0004 after API core |
| Web app frame, UI kit and demo on Render and Neon | in-process worker and reviewer (Sonnet) | `wip/p3-web-demo` | af2ac36 MERGE; lands with Helm |
| Helm chart for client production | in-process worker and reviewer (Sonnet) | `wip/helm-chart` | 4dca193; merge af2ac36, add `helm-check` |

In-process workers live in this leader session's git worktrees (`.claude/worktrees/`). If this session ends, re-dispatch their tasks from the roadmap. Committed `wip/*` work is lost unless it was pushed through a PR.

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (titles start with `P1`, `P2` or `P3`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
