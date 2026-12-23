# Engineering Standards

The bar for every change in this repo, human or AI. Reviewers reject PRs that violate a rule below. Rules are stack-agnostic; "e.g." items are examples, not decisions. Stack decisions live in `docs/decisions/`.

Keywords: **MUST** = blocks merge. **SHOULD** = follow unless the PR explains why not.

## 1. Principles

- **Correctness first.** A fast wrong answer is a bug. Make it right, then clear, then fast.
- **No silent failures.** Every error is surfaced, logged with context, and actionable. Nothing is swallowed.
- **One obvious path.** No hidden fallbacks, feature-flag leftovers, or temporary hacks. If something is temporary, it has a ticket ID and an expiry in a `TODO(ID):`.
- **Small, reversible changes.** Prefer many small PRs over one large one. Every change can be rolled back.
- **Measure, don't guess.** Performance, coverage, and bug causes are established with evidence (profiles, `EXPLAIN`, logs, failing tests).
- **Debuggable by design.** Code is organized so a failure can be located from its log line and reproduced in a test within minutes.
- **Security and accessibility are not optional.** They are part of "done", not follow-ups.

## 2. Code organization

- **MUST** organize by feature/domain (e.g. `billing/`, `projects/`, `tasks/`), not by technical type (`controllers/`, `utils/`).
- **MUST** respect dependency direction: UI/transport → application/service → domain → infrastructure adapters (DB, HTTP clients, queues). Inner layers never import outer ones. Rationale: domain logic stays testable without a framework.
- **MUST** keep the domain layer free of framework, ORM, and I/O imports. Adapters implement interfaces the domain/application layer defines.
- **MUST** expose each module through a single entry point (e.g. `index.ts`, `__init__.py`). Other modules import only from it, never from internals.
- **MUST NOT** introduce circular dependencies. Enforce in CI (e.g. `dependency-cruiser`, `madge`, `import-linter`). Not enforced yet: a follow-up.
- **MUST NOT** create catch-all modules (`utils`, `helpers`, `common`, `misc`). Name the concept or put the code with its only caller.
- **SHOULD** keep functions to one job and about 40 lines or fewer; split files over about 300 lines. Over-limit code needs a reason in the PR.
- **SHOULD** keep nesting to 3 levels or fewer; use early returns and guard clauses.
- **MUST** use intention-revealing names; no abbreviations except universal ones (`id`, `url`, `http`). Booleans read as `is*`/`has*`/`can*`/`should*`. Functions are verbs, types are nouns.
- **MUST** pass dependencies in (constructor/parameter injection) rather than importing singletons; time, randomness, and I/O are injected so tests control them.
- **MUST NOT** leave dead code, commented-out code, or unused exports. Git has history.

## 3. Types and validation

- **MUST** enable strict typing: e.g. TypeScript `strict` + `noUncheckedIndexedAccess`; Python type hints checked by `mypy --strict` or `pyright` strict.
- **MUST NOT** use `any`/`# type: ignore`/`@ts-ignore` without an adjacent comment giving the reason and a removal condition. Prefer `unknown` plus narrowing.
- **MUST** parse, don't validate, at every trust boundary (HTTP input, DB rows, env vars, queue messages, third-party API responses, file uploads) using a schema library (e.g. Zod, Valibot, Pydantic). Past the boundary, code works with typed values, never raw input.
- **MUST** derive types from schemas (one source of truth), not hand-copy them.
- **MUST** validate configuration at process startup and fail fast with a message naming the missing/invalid key. No reading `process.env`/`os.environ` outside the single config module.
- **SHOULD** model domain concepts as distinct types (e.g. `UserId` vs `ProjectId`, `Money`) and make illegal states unrepresentable (discriminated unions over boolean flag combos).

## 4. Error handling

- **MUST** use typed/domain errors (e.g. `ProjectNotFoundError`) with a stable machine-readable `code`; no throwing bare strings or generic `Error("failed")`.
- **MUST NOT** swallow exceptions. No empty `catch`, no `catch` that only logs and continues unless the code explicitly documents why continuing is safe.
- **MUST** add context when re-throwing (operation, identifiers) and preserve the original as `cause`.
- **MUST** handle each error at the layer that can act on it; otherwise let it propagate to the boundary handler. One central error handler per entry point (HTTP, job runner, CLI) maps errors to responses and logs.
- **MUST** separate audiences: user-facing messages are safe, helpful, and free of internals; internal messages and stack traces go to logs only.
- **MUST** return errors from HTTP APIs as RFC 9457 Problem Details (`application/problem+json`: `type`, `title`, `status`, `detail`, `instance`, plus extension members such as `code` and `requestId`). Never leak stack traces or SQL.
- **MUST** retry only idempotent operations, with exponential backoff plus jitter, a max attempt count, and a total timeout. Never retry on 4xx validation/authorization errors.
- **MUST** set explicit timeouts on every outbound call (HTTP, DB, queue). No unbounded waits.
- **SHOULD** use circuit breakers or bulkheads for flaky third-party dependencies once they exist.

## 5. Observability and debuggability

The owner's standing requirement: any failure can be diagnosed from logs, IDs, and a test, without guesswork.

- **MUST** emit structured JSON logs (one object per line) with: `timestamp` (UTC ISO 8601), `level`, `service`, `message`, `requestId`/`correlationId`, and `userId`/`tenantId` where safe.
- **MUST** use levels consistently: `error` = needs action; `warn` = degraded but handled; `info` = business/lifecycle events; `debug` = developer detail, off by default.
- **MUST** log at boundaries (request in/out, job start/finish, outbound call result) and on every error, with enough context to reproduce: inputs' identifiers (not payloads), operation, duration, error `code`, `cause` chain.
- **MUST NOT** log secrets, tokens, passwords, full payment data, or PII (emails, names, addresses, free-text user content). Redact at the logger, not by caller discipline.
- **MUST NOT** bind personal data (S3 or S4 fields) to child loggers: pino applies its bindings formatter to the root logger only, so redaction there is partial.
- **MUST** generate or accept a correlation ID at the edge, propagate it through every layer and outbound call, and return it to the client (e.g. `X-Request-Id`, and in Problem Details `requestId`).
- **MUST** use a stable error-code catalog (e.g. `PROJECT_NOT_FOUND`) documented in one place; the same condition always yields the same code.
- **MUST** expose liveness and readiness endpoints for every deployed service (the API: `/api/health`, `/api/ready`; the event relay and the worker: `/healthz`, `/readyz`; the web server: `/healthz`); readiness checks real dependencies.
- **MUST** instrument RED metrics (rate, errors, duration) per endpoint/job once services exist, and distributed tracing via OpenTelemetry across service/DB/outbound calls.
- **SHOULD** make failures reproducible: error logs carry enough identifiers to build a failing test, and `README`s document how to run locally with verbose logging.
- **MUST** start every bug fix with a failing test that reproduces it; the fix PR shows the test failing before and passing after.
- **MUST NOT** debug by committing `console.log`/`print`. Use the logger at `debug` level or remove the statement.

## 6. Testing

- **MUST** follow the pyramid: many fast unit tests, fewer integration tests, a small set of E2E tests.
  - **Unit:** domain and application logic, pure functions, validators. No network, DB, or filesystem.
  - **Integration:** adapters, DB queries/migrations, API contracts against real dependencies (e.g. Testcontainers Postgres), not mocks of the thing under test.
  - **E2E:** only critical user journeys (e.g. sign up, create project, invite member), run in CI against a production-like build.
- **MUST** use TDD for business logic: failing test first, then the minimum code, then refactor.
- **MUST** keep tests deterministic: no `sleep`/real timers, injected fixed clocks, seeded randomness, isolated data per test, no order dependence.
- **MUST** hold coverage at or above 80% line coverage on domain and application layers, measured per layer in CI. Not enforced yet in `apps/api` and `apps/web`: a follow-up. Do not chase a global vanity number; coverage without assertions does not count.
- **MUST NOT** weaken, skip, `.only`, comment out, or delete a test to get green. A failing test means the code or the test is wrong: fix the right one, and say which in the PR.
- **MUST** name tests by behavior (`rejects_invite_when_project_is_archived`), one behavior per test, arranged Arrange/Act/Assert.
- **MUST** quarantine a flaky test within one day with a ticket; flaky tests are bugs.
- **SHOULD** use property-based tests for parsers, money math, and permission rules.

## 7. Security

Public repo: assume attackers read the code. Baseline is **OWASP ASVS 5.0.0** at **Level 2** for the whole app. The Level 3 requirements apply to authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity. Approval and signature integrity includes financial approvals and payment release (IPC certification, WPS payroll). This matches spec 01 §7. The chapter mapping is in `docs/security/threat-model.md` §4.2 (decision D-01).

- **MUST** check authentication and authorization server-side on every request. Deny by default; routes opt in to access, never opt out.
- **MUST** perform object-level authorization on every resource access (prevent IDOR): verify the caller may access *this* record/tenant, not merely that they are logged in.
- **MUST** validate input on the server (allow-lists, length/size limits) and encode output for its context (HTML, URL, SQL, shell). Never build SQL by string concatenation: parameterized queries or a query builder only.
- **MUST** load secrets only from env vars or a secret manager. Never in the repo, logs, error messages, client bundles, or example files (use `.env.example` with placeholders). A leaked secret is rotated immediately, not just deleted.
- **MUST** hash passwords with a modern adaptive algorithm (Argon2id or bcrypt) if passwords are ever stored; prefer delegating to a vetted identity provider. Never invent cryptography.
- **MUST** commit lockfiles, enable automated dependency updates (Dependabot/Renovate), run dependency audit and secret scanning in CI, and pin CI actions to commit SHAs.
- **MUST** give tokens, CI credentials, and service accounts least privilege (e.g. `permissions: contents: read` on workflows).
- **MUST** set security headers on web responses: CSP (no `unsafe-inline` without nonce/hash), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, frame protections; cookies `HttpOnly`, `Secure`, `SameSite`.
- **MUST** rate-limit authentication and expensive endpoints; lock out or throttle credential stuffing.
- **MUST** write a short threat model (STRIDE or equivalent, in the ADR or PR) for any feature touching authentication, payments, or multi-tenancy, reviewed by the leader before implementation.
- **MUST** report vulnerabilities privately via `SECURITY.md`, never in public issues.

## 8. Data and persistence

- **MUST** manage schema through versioned, forward-only migrations committed with the code and reviewed like code. Never edit an applied migration.
- **MUST** use expand/contract for breaking changes: add new (nullable/compatible) → backfill → switch reads/writes → remove old in a later release. Each step is deployable alone.
- **MUST** enforce invariants in the database: foreign keys, `NOT NULL`, `UNIQUE`, `CHECK` constraints. Application validation is not a substitute.
- **MUST** index every foreign key and every hot query path; non-trivial queries come with `EXPLAIN (ANALYZE)` evidence in the PR.
- **MUST** enforce multi-tenant isolation at the data layer (e.g. Postgres row-level security or mandatory tenant-scoped repository), not only in handlers. Cross-tenant access has a test.
- **MUST** store timestamps in UTC (e.g. `timestamptz`) and convert at the UI edge. Store IDs as opaque (UUID/ULID), not sequential guessable integers on public surfaces.
- **MUST** store money as integer minor units or fixed-precision decimals with a currency code; never floats.
- **MUST** wrap multi-step writes in transactions; keep transactions short; no network calls inside them.
- **SHOULD** soft-delete only with a stated retention reason; otherwise delete for real. Keep an audit trail for security-relevant changes.
- **MUST** test migrations on a copy of realistic data and document the rollback/restore plan for destructive steps.

## 9. API design

- **MUST** keep a documented contract (OpenAPI 3.1) as the source of truth, versioned in the repo; generate types/clients from it or validate against it in CI.
- **MUST** use resource-oriented URLs (nouns, plural: `/projects/{id}/tasks`), correct HTTP methods and status codes, consistent `camelCase` or `snake_case` (pick one per ADR).
- **MUST** version the API (e.g. `/v1` prefix); breaking changes require a new version; additive changes do not. Follow SemVer 2.0.0 for published packages/SDKs.
- **MUST** paginate every list endpoint with a hard maximum page size; use cursor/keyset pagination for large or growing sets, never unbounded `OFFSET` scans.
- **MUST** accept an `Idempotency-Key` on unsafe operations that clients may retry (e.g. payments, create-with-side-effects); same key returns the same result.
- **MUST** return errors as in section 4 and include the request ID in every response header.
- **SHOULD** support filtering and sorting through documented, allow-listed fields only.
- **MUST** deprecate with notice: `Deprecation`/`Sunset` headers and a changelog entry before removal.

## 10. Frontend and accessibility

- **MUST** meet WCAG 2.2 Level AA. Accessibility defects are bugs with the same priority as functional defects.
- **MUST** use semantic HTML first (`button`, `a`, `label`, landmarks, headings in order); ARIA only to fill gaps, never to replace native elements.
- **MUST** make every interaction keyboard-operable with a visible focus indicator, logical tab order, no keyboard traps, and target size of at least 24x24 CSS px (WCAG 2.2 SC 2.5.8).
- **MUST** meet text contrast of 4.5:1 (3:1 for large text and UI components); never convey meaning by color alone; respect `prefers-reduced-motion` and `prefers-color-scheme`.
- **MUST** label all form fields, associate errors with inputs, and announce dynamic updates (live regions).
- **MUST** automate checks (e.g. axe in component/E2E tests, eslint-plugin-jsx-a11y) and do a manual keyboard pass on new UI.
- **MUST** meet Core Web Vitals "good" thresholds at the 75th percentile: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1. Set a JS bundle budget per route (default ≤ 200 KB gzip initial) and fail CI on regression.
- **MUST** use design tokens (color, spacing, type, radius, motion) rather than hard-coded values.
- **MUST** implement loading, empty, and error states for every data view, and error states offer a retry or next step.
- **SHOULD** treat the client as untrusted: no secrets, no authorization decisions, no sensitive data beyond what the user may see.
- **SHOULD** keep user-facing strings out of components (i18n-ready) even before translations exist.

## 11. Performance and scalability

- **MUST** set performance budgets up front per feature (e.g. API p95 < 300 ms, page LCP ≤ 2.5 s) and check them in CI or load tests where practical.
- **MUST** profile before optimizing; the PR shows the measurement before and after. No speculative optimization.
- **MUST** avoid N+1 queries (batch, join, or dataloader); assert query counts in tests for hot paths.
- **MUST** bound every queue, list, cache, payload, upload, and concurrency level. Unbounded means an outage waiting to happen.
- **MUST** make background work idempotent and resumable; handle poison messages with a dead-letter path.
- **SHOULD** reason about 10x load for anything on a hot path: what breaks first, and is it noted in the PR or ADR?
- **SHOULD** cache only with a defined invalidation rule and TTL; cache keys include tenant.

## 12. Git and pull requests

- **MUST** use trunk-based development on `main`; `main` is always releasable and protected (no direct pushes, no force-push).
- **MUST** use short-lived branches (merged within days): `claude/<phase>-<slug>` for agent work, `feat/<slug>`, `fix/<slug>`, `chore/<slug>` otherwise.
- **MUST** write commits in Conventional Commits 1.0.0 (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:`; `!` or `BREAKING CHANGE:` footer for breaking changes). Subject imperative, 72 chars or fewer, body explains why.
- **MUST** keep PRs small and single-purpose: aim for under 400 changed lines of non-generated code. Refactors and behavior changes go in separate PRs.
- **MUST** fill the PR template completely, including verification evidence (commands run and their output, screenshots for UI). "Works on my machine" is not evidence.
- **MUST** have CI green before merge; squash-merge to keep `main` linear. Never merge red, never bypass checks.
- **MUST NOT** commit secrets, `.env` files, large binaries, or generated artifacts that CI can rebuild.
- **MUST** keep `main` deployable: incomplete features hide behind a flag with an owner and removal date.

## 13. Documentation

- **MUST** give every app/package a `README.md`: what it is, how to run, how to test, how to deploy, and where to look when it breaks.
- **MUST** record an ADR in `docs/decisions/` (numbered, one decision each: context, decision, consequences, alternatives) for any decision that is hard to reverse or surprising to a newcomer.
- **MUST** write comments to explain *why* (constraints, trade-offs, links to ADR/issue), not *what* the code does. If a comment explains what, rename or restructure instead.
- **MUST** update docs in the same PR as the code that changes them; stale docs are defects.
- **SHOULD** document public module APIs and error codes where they are defined (TSDoc/docstrings), and keep runbooks for each alert.
- **MUST** keep `docs/HANDOVER.md` current at phase end so a fresh agent can continue without chat history.

## 14. Definition of Done

A task is done only when every applicable box is true. The PR description lists them.

- [ ] Code follows these standards (layering, types, error handling) and passes lint, format, and type checks.
- [ ] Tests written first for logic; new behavior and failure paths covered; no test weakened or skipped.
- [ ] Bug fixes include a regression test that failed before the fix.
- [ ] CI is green (lint, types, tests, dependency audit, secret scan, build).
- [ ] Observability in place: structured logs with correlation ID, error codes, metrics/health hooks for new endpoints or jobs.
- [ ] No secrets or PII in code, logs, fixtures, or screenshots.
- [ ] Security review done for auth, payments, multi-tenancy, file upload, and any new external input; threat model linked.
- [ ] Migrations are forward-only, indexed, constrained, and have a rollback/restore note.
- [ ] Accessibility checked (keyboard + automated) and loading/empty/error states present for UI changes.
- [ ] Docs updated: README, API contract, ADR if the decision is hard to reverse.
- [ ] PR is small, single-purpose, and contains verification evidence.
- [ ] `docs/HANDOVER.md` updated at phase end; follow-ups captured, not left in chat.
