# @pm/api

NestJS (Fastify) modular-monolith API. Stack and rationale:
[ADR-0004](../../docs/decisions/0004-technology-stack-modular-monolith.md).
Setup, environment variables and troubleshooting:
[docs/development.md](../../docs/development.md).

## Run

```bash
pnpm --filter @pm/api dev       # watch mode (needs DATABASE_URL, see development.md)
pnpm --filter @pm/api build && pnpm --filter @pm/api start
```

## Test

```bash
pnpm --filter @pm/api test:unit         # no Docker
pnpm --filter @pm/api test:integration  # real Postgres via Testcontainers (needs Docker)
```

## Structure

```text
src/
  main.ts                 entry point: validate config, build the app, listen
  app.module.ts           root module; one Nest module per bounded context is added here
  bootstrap/              HTTP adapter and shared HTTP setup (request id, Swagger UI)
  config/                 the only place that reads process.env; Zod-validated
  platform/               cross-cutting infrastructure
    context/              AsyncLocalStorage request context (requestId, tenantId)
    database/             pool, Drizzle schema, withTenant, role-aware access
    errors/               DomainError and friends
    http/                 RFC 9457 filter, request ids, route decorator, Zod pipe
    logging/              pino JSON logging
  modules/<feature>/      one folder per feature: controller -> service -> repository
drizzle/                  forward-only SQL migrations (generated, reviewed)
test/                     HTTP-level tests and Testcontainers integration tests
```

## Adding a module

1. Add the route contract(s) to `packages/contracts` (`defineRoute`) and list them in `ALL_ROUTES`. The OpenAPI document and the route registration both come from it.
2. Create `src/modules/<feature>/` with `<feature>.controller.ts` (`@Route(contract)`), `<feature>.service.ts` and `<feature>.repository.ts`, and a `<feature>.module.ts`. Import the module in `app.module.ts`.
3. Repositories reach tenant-owned tables only through `Database.withTenant(...)`.
4. Throw `DomainError` subclasses with a code from `PROBLEM_CODES`; the global filter turns them into problem+json.
5. Validate input with `ZodValidationPipe` and a schema from `@pm/contracts`.

## Where to look when it breaks

- A failing request: take its `requestId` (response header or problem body) and grep the logs.
- Startup failure: the message lists every invalid environment variable.
- `/api/ready` returns 503: the log line `Readiness check failed` carries the database error.
