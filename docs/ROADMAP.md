# Roadmap

The leader plans phases here before dispatching any work (L-007). Each phase
lists a goal, deliverables and exit criteria. A phase is `done` only when its
exit criteria are met, its PRs are merged and `docs/HANDOVER.md` is updated
(L-010).

Allowed status values: `planned`, `in progress`, `blocked`, `done`. CI checks
this file's structure.

## Phase 0 — Foundation & governance

**Status:** done

**Goal:** make the repository self-describing and safe to work in from any Claude account.

**Deliverables:**

- [x] `CLAUDE.md` operating manual that auto-imports the handover
- [x] `docs/LEDGER.md` with the owner's instructions L-001 to L-013
- [x] `docs/HANDOVER.md` in SBAR format, plus this roadmap
- [x] ADR-0001 to ADR-0003 (ADR practice, agent orchestration, repo as source of truth)
- [x] `docs/ENGINEERING_STANDARDS.md` and `docs/AGENT_PLAYBOOK.md`
- [x] Repo hygiene: `.gitignore`, `.editorconfig`, `.gitattributes`, PR and issue templates, Dependabot for Actions, `SECURITY.md`
- [x] CI: markdown lint, governance checker with unit tests, gitleaks secret scan, actionlint and zizmor
- [x] `main` protected: required CI checks, linear history, no force-push

**Exit criteria:** every deliverable is merged to `main` with green CI, and the handover is updated.

## Phase 1 — Product discovery & specification

**Status:** blocked

**Blocked on:** business direction from the owner (open questions in `docs/HANDOVER.md` › Assessment).

**Goal:** a product brief precise enough to drive architecture and break into parallel work.

**Deliverables:**

- `docs/product/BRIEF.md`: problem statement, target users and personas, MVP scope, non-goals, success metrics
- MVP feature list as user stories, each with testable acceptance criteria
- A competitive scan of 5–8 comparable products: how they position themselves, their pricing, and the gaps we can exploit
- Owner sign-off on the brief, recorded in the ledger

**Exit criteria:** the owner has confirmed the brief and every MVP story has acceptance criteria.

## Phase 2 — Architecture & scaffolding

**Status:** planned

**Goal:** a running, deployable skeleton with production-grade tooling.

**Deliverables:**

- ADRs for the stack, hosting, data store, authentication, multi-tenancy model and observability
- System architecture diagram and initial data model
- Monorepo scaffolding with typed config, lint and format, unit and integration test harness
- CI extended with typecheck, lint, tests and build, all made required checks on `main`
- Preview or staging deploy pipeline, plus structured logging, error tracking and a health endpoint

**Exit criteria:** an empty app deploys to staging from `main` through CI, and its health check is green.

## Phase 3 — MVP feature delivery

**Status:** planned

**Goal:** implement the MVP stories from Phase 1.

**Deliverables:** to be split into parallel workstreams of 3–10 workers once Phase 1 is done. Each story ships with tests, docs and observability.

**Exit criteria:** every MVP story passes its acceptance criteria in staging.

## Phase 4 — Hardening & launch readiness

**Status:** planned

**Goal:** confidence to put real users on the product.

**Deliverables:** security review (threat model, OWASP ASVS checks), performance budgets verified, WCAG 2.2 AA audit, end-to-end tests for the critical journeys, runbooks, backup and restore drill, and launch checklist.

**Exit criteria:** launch checklist signed off by the leader and the business go-ahead given by the owner.
