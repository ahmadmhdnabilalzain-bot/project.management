# Roadmap

The leader plans phases here before dispatching any work (L-007). Each phase
lists a goal, deliverables and exit criteria. A phase is `done` only when its
exit criteria are met, its PRs are merged and `docs/HANDOVER.md` is updated
(L-010).

Product scope and releases (R1–R5) are defined in `docs/product/VISION.md`.
Phases deliver those releases. Phases with no dependency between them run in
parallel.

Allowed status values: `planned`, `in progress`, `blocked`, `done`. CI checks
this file's structure.

## Phase 0 — Foundation & governance

**Status:** done

**Goal:** make the repository self-describing and safe to work in from any Claude account.

**Delivered** (PR #1): `CLAUDE.md` with the auto-imported handover, ledger, roadmap, ADR-0001 to ADR-0003, engineering standards, agent playbook, repo hygiene, and CI (markdown lint, governance checker with tests, gitleaks history scan, actionlint and zizmor), all green on GitHub.

**Carried over:** protecting `main` with required checks. The GitHub API proxy in Claude sessions refuses this, so it is an owner action (see `docs/HANDOVER.md`).

## Phase 1 — Product specification

**Status:** in progress

**Goal:** module specifications precise enough to build from, covering 100% of the owner's blueprint (L-014) and the upgrades (L-015).

**Deliverables:**

- [x] `docs/product/VISION.md`: parties, principles, release strategy (R1–R5)
- [x] `docs/product/UPGRADES.md`: U-01 to U-37
- [x] Blueprint stored verbatim at `docs/product/source/`
- [x] Seven module specs in `docs/product/modules/` (01–07), each following `TEMPLATE.md`, written in parallel by Sonnet sessions (PRs #4–#10)
- [x] `docs/product/TRACEABILITY.md`: all 148 blueprint items (BP IDs) mapped to a module spec and release (PR #3). `scripts/sync_traceability.py --check` keeps it in sync (PR #17)
- [ ] Reconciliation, then spec edits for every conflict found:
  - [x] One permission catalogue in spec 01 §3.3, checked by `scripts/check_permission_catalogue.py` (PR #22)
  - [x] `GLOSSARY.md` with a conflict register, C-1 to C-33 (PR #20)
  - [x] `INTEGRATION_MAP.md` with 52 seam gaps (PR #24); glossary leader rulings, C-34 (PR #30)
  - [x] ADR-0010 for devices, kiosks and QR, amended with the owner's rulings L-032 and L-033 (PR #14)
  - [x] Spec-edit pass: one worker per spec applies C-1 to C-34, G-01 to G-52, ADR-0010's required changes, threat model D-04, D-10 and D-14, the catalogue follow-ups and L-030 to L-033. Specs 01, 03 and 07 merged (PRs #40, #35, #36); 02, 04, 05 and 06 in review; a spec 01 catalogue follow-up collects the other specs' permission requests
  - [x] Spec rulings: escrow retention owned by spec 05 (PR #25), payroll maker-checker in spec 06 (PR #16)
- [x] Party catalogue v2 (L-038 to L-040): `docs/product/PARTIES.md` with every project party, its tier, class, appointment, default dashboard and visibility; spec 01 party classes, party types and appointments; ADR-0005 Amendment 2 (contract-scoped commercial visibility, project-visible site status); then the spec 02–07 edits from its impact list
- [x] UAE project lifecycle research (L-044): stages, approvals per emirate and the parties at each stage, start to handover, for residential, industrial and commercial projects. It settles the party catalogue and the R1 party scope.
- [x] Scope ends at handover (L-042): remove the unit QR and occupant-defect items from specs 01, 02 and 04 and ADR-0010.
- [x] L-041 gap analysis: walk every party's day through specs 01–07 and record each gap as an upgrade (U-38 onwards) with its release; R1 changes go to the owner for sign-off
- [x] Leader review of every spec (independent reviewer per spec, findings fixed before merge)
- [x] Owner sign-off on the R1 scope, recorded in the ledger (L-052: every item, and the demo must be perfect)
- [ ] R1 coverage matrix: every signed-off item mapped to its spec or design section, its acceptance criteria and its demo story, with each gap closed
- [ ] Device attendance in R1 (L-053): ADR-0010 amendment, spec 06 and 04 edits, then the code slices and the demo device simulator

**Exit criteria:** every BP item is traced to a spec and release, every R1 capability has acceptance criteria, and the owner has confirmed the R1 scope.

## Phase 2 — Architecture & scaffolding

**Status:** in progress

**Goal:** a running skeleton with production-grade tooling, on the stack in ADR-0004.

**Deliverables:**

- [x] ADR-0004 (stack), ADR-0005 (tenancy and access), ADR-0006 (rule packs), ADR-0007 (attachments pipeline), ADR-0008 (AI boundary)
- [x] Monorepo foundation: pnpm and Turborepo, `apps/api` (NestJS/Fastify, health endpoint, config validation, structured logging, OpenAPI), `packages/contracts`, `packages/config`, Drizzle with a first migration and an RLS isolation test, Docker Compose dev stack, CI jobs for lint, typecheck, test and build (PR #12)
- [x] `apps/web` shell: Vite, React, router, Tailwind, English and Arabic with RTL switch, auth via Keycloak (PR #23)
- [x] Hosting ADR-0009 accepted: AWS me-central-1, ECS Fargate, OpenTofu, GitHub OIDC, residency rules (PRs #15, #26)
- [ ] ADR-0012 deployment targets and portability: demo on Render and Neon, production per client in the UAE on the client's chosen provider, AWS kept as the reference target (L-031, in progress)
- [ ] Demo environment on Render and Neon: container images, Render Blueprint, Neon roles, runbook, synthetic data only. It replaces the AWS staging environment until a client deployment exists (L-031, in progress)
- [ ] Government-client compliance requirements (Dubai, Abu Dhabi, federal), verified from official sources (L-030, in progress)
- [x] API hardening, round 1: helmet, a fixed allowlist of 4xx messages, typed test doubles (PR #18)
- [x] API hardening, round 2: problem codes per status, no CORS (same origin), `trustProxy` hops, Dependabot fixes, RLS fitness and log-redaction gaps from the threat model (PR #32; review follow-ups in PR #41)
- [ ] Browser session model: ADR-0011, a backend-for-frontend with an HttpOnly session cookie (threat model D-03; PR #29 in review)
- [ ] CI security jobs: dependency audit, dependency review, CodeQL, SBOM and image scan, with compose images bumped and pinned by digest (threat model D-15; PR #27 in review)
- [x] Threat model and OWASP ASVS 5.0.0 control map, started early (PR #19), with the leader's rulings on D-01 to D-16 and the owner's QR rulings (PR #28)

**Exit criteria:** `make check` and CI are green on code jobs, the dev stack starts with one command, and an empty app deploys to the demo environment (L-031).

## Phase 3 — Platform core

**Status:** in progress

**Goal:** the shared engine every module stands on (spec 01).

**Deliverables:** tenants and organisations; multi-party projects with participants; project hierarchy (WBS/LBS down to unit); identity and SSO; the RBAC and ABAC policy service (L-026); documents and attachments with the processing pipeline (ADR-0007); the approval and workflow engine with SLAs (U-03); the My Work inbox (U-04); notifications (in-app, email); audit log; search (U-02); the rules module with Federal and Dubai packs (ADR-0006); bilingual UI shell; dashboard framework; basic forms builder (U-07).

**Work packages.** Started early because of L-034. Slices run in parallel with disjoint files and land one by one; each new migration is regenerated after the previous slice merges.

- [ ] Tenancy core: organisations, project participants, users and memberships, with RLS on every table (in progress)
- [ ] Audit log: append-only, per-tenant hash chain, written in the same transaction, verifier, anchor port (in progress)
- [ ] Policy service: `@pm/policy` RBAC plus ABAC engine, catalogue generated from spec 01 §3.3, NestJS guard, 404 for hidden objects (in progress)
- [ ] API auth-session module and the web `features/auth` swap, after ADR-0011 is accepted
- [ ] ADR-0013 event transport (transactional outbox with BullMQ consumers), then its implementation
- [ ] Project hierarchy: WBS and LBS down to unit, with `wbs_node.cost_code_id`
- [ ] Attachments pipeline per ADR-0007 and D-16, behind the S3-compatible port
- [ ] Approval and workflow engine with SLAs (U-03), after its ADR
- [ ] My Work inbox, notifications, search, rules module, dashboards, forms builder
- [ ] L-041 designs: demo persona entry with a seeded synthetic project (demo profile only), ADR-0020 in-app chat, ADR-0008 amendment for AI review hints, company stamps, the submittal review chain with the resubmission gate, the cross-party blocker register, and client oversight with baseline and delay alerts

**Exit criteria:** a demo project with all four party types runs an attachment-rich approval end to end, with audit trail and correct isolation proven by tests.

## Phase 4 — R1: Document control, approvals & authorities

**Status:** planned

**Goal:** spec 02 delivered on the platform core. Can run in parallel with Phase 5.

**Deliverables:** CDE and drawing register with revisions and QR currency check (U-06); submittals (MAS, SD, MS/RAMS); RFIs with SLA; instructions and correspondence; transmittals; drawing pins (U-05); NOC and authority lifecycle tracker with expiry alerts.

**Exit criteria:** acceptance criteria in spec 02 for R1 pass in staging.

## Phase 5 — R1: Site operations

**Status:** planned

**Goal:** specs 03 and 04 (R1 parts) delivered. Can run in parallel with Phase 4.

**Deliverables:** daily site reports with weather auto-capture (U-17); **live site progress report in government formats** (L-025, U-16); **weekly site meetings** with MoM and action tracking (L-024, U-15); QA/QC (ITP, WIR, MIR, NCR, lab tests); HSE core (observations, TBT, PTW, incidents, midday-break compliance); snagging; developer and consultant monitoring dashboards.

**Exit criteria:** acceptance criteria in specs 03 and 04 for R1 pass in staging.

## Phase 6 — R1 hardening & pilot

**Status:** planned

**Goal:** confidence to put a real project on R1.

**Deliverables:** threat model and security review (OWASP ASVS), government-client compliance checks where the pilot client is a government entity (L-030), performance budgets verified, WCAG 2.2 AA audit, end-to-end tests for critical journeys, the pilot client's dedicated UAE production deployment on its chosen hosting (ADR-0012), backup and restore drill, runbooks, a pilot with a live project, and a feedback loop.

**Exit criteria:** the pilot project uses R1 daily for two weeks with no Sev-1 issues, and the owner gives the go-ahead.

## Phase 7 — R2: Planning, commercial & mobile

**Status:** planned

**Goal:** release R2 (specs 03 planning parts and 05, plus mobile).

**Deliverables:** P6 (XER) and MSP import, baselines, lookahead, EVM; BOQ and estimation; contracts, IPCs, variations, EOT claims with an evidence chain (U-23); subcontracts and back-charges; bonds, insurance and risk register; native offline-first mobile apps (sync-engine ADR first); push and WhatsApp notifications; data import kit (U-12); public API (U-13).

**Exit criteria:** R2 acceptance criteria pass, and the mobile apps work offline in a basement test.

## Phase 8 — R3: Resources & supply chain

**Status:** planned

**Goal:** release R3 (spec 06).

**Deliverables:** workforce compliance and expiry alerts, attendance and productivity, payroll with UAE labour-law rules and WPS SIF generation, procurement (MR, RFQ, PO), imports and customs with landed cost, inventory and 3-way match, concrete logs, plant and fleet, camps and transport, vendor scorecards (U-27).

**Exit criteria:** R3 acceptance criteria pass, and the WPS SIF files validate against the bank format.

## Phase 9 — R4: Finance, compliance & closeout

**Status:** planned

**Goal:** release R4 (specs 07 and the remaining parts of 04 and 05).

**Deliverables:** project accounting and committed cost, IFRS 15, VAT engine (FTA rules, reverse charge), corporate-tax tagging, multi-currency, PDC register, sustainability tracking, T&C, handover and warranties, DLP close-out (pending owner question l; no occupant reporting, L-042), disputes vault, ERP connectors (no escrow or property sales, L-055).

**Exit criteria:** R4 acceptance criteria pass, and tax outputs are reviewed by a qualified UAE tax professional.

## Phase 10 — R5: AI assistant

**Status:** planned

**Goal:** the Claude-based helper agent (L-017) under ADR-0008.

**Deliverables:** drawing reading, BOQ extraction, submittal-versus-spec checks, bilingual drafting, natural-language questions over data, photo understanding, contract Q&A (U-31 to U-37), each with an evaluation set.

**Exit criteria:** every capability meets its evaluation thresholds, and tenant opt-in and data-residency terms are in place.

## Phase 11 — Integrations & scale

**Status:** planned

**Goal:** fit into enterprise ecosystems and scale.

**Deliverables:** two-way P6 sync, BIM viewers and clash issues (IFC), biometric and gate hardware, UAE PASS signing, BI connector, IoT and telematics (U-22). Dedicated per-client deployments moved to ADR-0012 and Phase 6 (L-031).

**Exit criteria:** defined per integration when the phase is planned.
