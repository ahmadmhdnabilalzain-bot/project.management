# Handover

**Last updated:** 2026-12-07, evening. The owner answered the business questions (L-030 to L-034): government clients likely, no single cloud (demos on Render and Neon, production per client), labourers report through foremen, no anonymous drawing view, and speed first. The spec-edit pass and Phase 3 platform core run in parallel. Leading session: `session_01VEtrwmMHAftPqPrYpHp3np`.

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
- **Owner answers, 2026-12-07** (ledger L-030 to L-034):
  - Government entities such as RTA and DEWA are likely clients (L-030).
  - No single cloud. Demos run on Render and Neon, and each signed client gets its own hosting (L-031). ADR-0012 replaces AWS-only hosting, and the demo environment replaces AWS staging.
  - Labourers report hazards through their foreman. There is no kiosk hazard reporting (L-032).
  - Drawings opened from a QR code show only to authorised roles. There is no anonymous drawing page (L-033).
  - Speed first: keep the worker capacity full (L-034).
  - Question e (occupant defect reporting) was not understood. It is re-asked in plain words below.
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
     - e. Occupant defects, in plain words: after handover, residents or tenants of a unit may find defects (a leak, a crack) during the defects liability period. Should they report them by scanning a QR sticker in the unit? If so, who may: anyone, only the registered owner or tenant of that unit, or nobody (only the developer's facility team reports)?
     - g. When a client signs, who provides and runs its hosting? The client in its own cloud or data centre, us in a UAE environment we run and charge for, or it depends on the client?
  4. When the demo environment is ready: a Render account, a Neon account and a Cloudflare account, each with billing. An agent follows the runbook; the owner only creates the accounts.
  5. Soon: sign off the R1 scope after the spec-edit pass (the Phase 1 exit criterion), including G-24 (back-charges in R1).
  6. For the local session: verify the blocked government pages listed in section 6 of `docs/security/government-compliance.md` and section 7 of `docs/research/hosting-provider-matrix.md`.

## Recommendation

1. As each worker reports a PR or a local `wip/*` branch, verify it against its brief. Get an independent Sonnet reviewer for code and ADRs, and merge on green, pinned to the reviewed SHA. In-process work lands through the leader branch, one PR at a time, in this order:
   - tenancy core, then audit log, then project structure (each regenerates its migration after the previous merge);
   - policy service (add `python3 scripts/gen_permission_catalogue.py --check` to `make governance` and CI when it lands);
   - web frame, then the demo deployment.
   Each code slice gets an independent Sonnet reviewer with mutation checks before it lands.
2. ADR order: #29 (ADR-0011) after its fixes, then ADR-0012 (`wip/adr-0012`, done), then ADR-0013 (`wip/adr-0013`, done, under independent review), then ADR-0014 (approval engine, being written).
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
| Specs, foundation, glossary, catalogue, integration map, ADR-0009, ADR-0010, threat model, API hardening 1 and 2, web shell, spec-edit 01/03/07 | worker sessions | PRs #3–#32, #35, #36, #40 | merged |
| Spec-edit 02 | session `session_01VEtrwkK2xAxuoeDg4txExz` (Sonnet) | PR #34 | review passed; merging main |
| Spec-edit 04 | session `session_01VEtrwirrKisBhFkoLYmE2z` (Sonnet) | PR #38 | review fix: `presenter_asserted`, no co-sign |
| Spec-edit 05 | session `session_01VEtrwk2pdM7rnX5zNM5ADj` (Sonnet) | PR #37 | review fix: ADR-0013 reference, three event rows |
| Spec-edit 06 | session `session_01VEtrwmaKVHHV8GifFnu1tJ` (Sonnet) | PR #39 | review fix: minimal deployment R2, `presenter_asserted` |
| Spec 01 catalogue and rulings follow-up | session `session_01VEtrwkskhpiFXBKig7MaZJ` (Sonnet) | new PR | briefed |
| CI security jobs | session `session_01VEtrwjeestrMgp9txJ3J9y` (Sonnet) | PR #27 | applying the image-scan ruling |
| ADR-0011 backend-for-frontend, review fixes | session `session_01VEtrwo4QTdzNQkkJU6bcw2` (Sonnet) | PR #29 | fixes in progress |
| RLS fitness and redaction follow-up from #32's review | session `session_01VEtrwitjvb1Lx3zykshf5q` (Sonnet) | PR #41 (draft) | in progress |
| ADR-0005 (D-05 party scope, JV, directory) and ADR-0007 (D-16) amendments | session `session_01VEtrwj29vJYUWxvsMwKWH9` (Sonnet) | its branch | briefed |
| ADR-0014 approval and workflow engine | session `session_01VEtrwnnE8D5hXz8EhfBbBK` (Sonnet) | its branch | briefed; draft until 0013 lands |
| `@pm/rules` rule-pack engine (ADR-0006) | session `session_01VEtrwnjYtYpB9ML2z8Jw6e` (Sonnet) | its branch | briefed |
| Attachments storage slice 1 | session `session_01VEtrwjA6fEZcvmEoh81E4S` (Sonnet) | `claude/p3-attachments-storage` | pending: start refused by the session cap; message it when a slot frees |
| ADR-0012 deployment targets | in-process worker (Sonnet) | `wip/adr-0012` | done; lands after #29 |
| ADR-0013 event outbox | in-process worker (Sonnet) | `wip/adr-0013` | done; independent review running |
| Tenancy core | in-process worker (Sonnet) | `wip/p3-tenancy-core` | applying rulings (re-invite, problem codes) |
| Audit log | in-process worker (Sonnet) | `wip/p3-audit-log` | done; lands after tenancy |
| Policy service | in-process worker (Sonnet) | `wip/p3-policy-service` | applying five security fixes and rulings |
| Project structure (WBS and locations) | in-process worker (Sonnet) | `wip/p3-project-structure` | running |
| Web app frame and UI kit | in-process worker (Sonnet) | `wip/p3-web-frame` | running |
| Demo on Render and Neon | in-process worker (Sonnet) | `wip/demo-render-neon` | running |
| Government progress-report research | owner's local session (L-027, L-028) | PR #33 | research running |

In-process workers live in this leader session's git worktrees (`.claude/worktrees/`). If this session ends, re-dispatch their tasks from the roadmap. Committed `wip/*` work is lost unless it was pushed through a PR.

## How to resume

1. Read `CLAUDE.md` (it loads automatically, together with this file).
2. Sync and look at recent history: `git fetch origin && git log --oneline -15 origin/main`.
3. List open PRs: `gh api "repos/ahmadmhdnabilalzain-bot/project.management/pulls?state=open" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'`.
4. Check every row in **Active work**. Find worker sessions with `list_sessions` (titles start with `P1`, `P2` or `P3`). A row with no live session and no PR gets re-dispatched using the brief pattern in `docs/AGENT_PLAYBOOK.md`.
5. Read the newest entries at the end of `docs/LEDGER.md` for instructions that came after this update.
6. Find the current phases in `docs/ROADMAP.md` and continue from **Recommendation** above.
7. Before pushing anything, run `make check`.
