# 0004. Technology stack: TypeScript modular monolith

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session

## Context

The product spans about 20 bounded contexts (`docs/product/VISION.md`). It
needs a REST API for web, mobile, integrations and ERP connectors; bilingual
RTL web; offline-first mobile; heavy document processing; background jobs
(SLA timers, expiry alerts, file processing); and hosting in the UAE. It is
built mostly by AI workers, so consistency and strong conventions matter more
than novelty (L-012). It is operated by a small team, so the number of moving
parts must stay low.

## Decision

- **One language: TypeScript (strict)** for API, web, mobile and shared contracts. Use the Node.js LTS line current at scaffold time, pinned via `.nvmrc` and `engines`.
- **Monorepo:** pnpm workspaces and Turborepo. The layout is `apps/` for deployables (`api`, `web`, later `mobile` and `worker`) and `packages/` for shared code (`contracts`, `ui`, `config`, `domain-*` as they emerge).
- **API: NestJS on the Fastify adapter, as a modular monolith.** There is one deployable with one Nest module per bounded context, and modules interact only through their public service interfaces or domain events. No module reads another module's tables. Splitting a module into a service later should be a deployment change, not a rewrite. Validation uses Zod schemas shared from `packages/contracts`. The API contract is OpenAPI 3.1, generated and published. Errors use RFC 9457 Problem Details.
- **Database: PostgreSQL**, accessed with Drizzle ORM and versioned SQL migrations (drizzle-kit). Tenant isolation uses row-level security (ADR-0005). Full-text search starts in Postgres (FTS plus `pg_trgm`), with a dedicated search engine only when measured need requires one.
- **Jobs and events:** BullMQ on a Redis-compatible store (Valkey) for queues, schedules and SLA timers. The transactional outbox pattern publishes domain events reliably.
- **Files:** S3-compatible object storage (MinIO locally, a UAE-region bucket in production), with presigned uploads and a processing pipeline (ADR-0007).
- **Identity:** Keycloak (self-hosted in-region) as the OIDC provider. It handles MFA, enterprise SSO (OIDC/SAML federation for customers' Entra ID and others), organisations, and identity brokering for UAE PASS later. The API validates JWTs and handles authorisation itself (ADR-0005).
- **Web:** React with Vite, TanStack Router and TanStack Query, Tailwind CSS with logical properties for RTL, accessible primitives (Radix-based shadcn/ui), and react-i18next for English and Arabic. It is a single-page app, because the product sits behind login and SEO is irrelevant.
- **Mobile (R2):** Expo (React Native) sharing `contracts` and domain logic. The offline sync engine is chosen by a spike ADR at the start of R2.
- **Documents and PDFs:** Gotenberg (headless Chromium and LibreOffice) for bilingual PDF generation and Office conversion, and PDF.js for viewing.
- **Quality tooling:** ESLint (typescript-eslint, strict type-checked) and Prettier. Vitest for unit tests, Testcontainers (real Postgres) for integration tests, Playwright for end-to-end tests.
- **Observability:** pino structured JSON logs with request and tenant IDs, OpenTelemetry traces and metrics, and an error tracker (provider chosen with hosting, PII scrubbed).
- **Local development:** Docker Compose runs Postgres, Valkey, MinIO, Keycloak, Mailpit and Gotenberg. `make` and `pnpm` scripts are the entry points.
- **Versions** are verified against official sources and pinned at scaffold time, never guessed.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Microservices from day one | Independent scaling | Huge operational and consistency cost with no proven need | A modular monolith keeps that option open |
| Next.js full stack | One framework | SSR and caching complexity with no SEO need, and still needs a separate API for mobile and integrations | An SPA plus a dedicated API is simpler |
| Prisma ORM | Popular, good DX | Awkward with per-request RLS settings and heavier runtime | Drizzle is SQL-first and fits RLS |
| Python (Django/FastAPI) backend | Strong for data and AI work | Two languages across web, mobile and API, and no shared contracts | The AI module calls the API either way |
| Hosted auth (Auth0, Clerk) | Less to run | Data residency and cost at scale, and weaker UAE PASS brokering | Self-hosted Keycloak stays in the UAE |

## Consequences

- **Positive:** one language end to end with shared validation; strong module conventions that AI workers can follow; standard, well-documented components.
- **Negative:** Keycloak and Gotenberg are extra services to run. NestJS decorators add some boilerplate.
- **Follow-ups:** the Phase 2 scaffold session creates the skeleton and CI jobs (lint, typecheck, test, build). Hosting gets its own ADR (UAE region: AWS me-central-1 or Azure UAE North) before staging. The mobile sync engine gets a spike ADR at the start of R2.
- **Revisit when:** a module's load or team ownership justifies extracting it, or Postgres search no longer meets measured latency or Arabic-relevance targets.
