# @pm/contracts

Shared Zod schemas and route contracts: the single source of truth for the HTTP
API surface. Clients (web, mobile, integrations) and the API import types and
validators from here instead of hand-copying them.

## What is in it

- `problem.ts`: RFC 9457 Problem Details schema and the stable error-code catalogue (`PROBLEM_CODES`).
- `health.ts`: liveness and readiness response schemas.
- `routes.ts`: `defineRoute` and the route contracts. `ALL_ROUTES` lists every operation the API exposes.
- `openapi.ts`: `buildOpenApiDocument`, a pure function that turns route contracts into an OpenAPI 3.1 document.

## Use

```ts
import { healthResponseSchema, type HealthResponse } from '@pm/contracts';
```

The package is consumed from `dist`, so build it first (`pnpm build`; Turborepo
does this before dependent tasks).

## Test

```bash
pnpm --filter @pm/contracts test
```

## Adding a module's contracts

A module keeps its contracts in its own folder, so parallel module PRs never edit the same file:

1. Create `src/<module>/` with an `index.ts`. Put the module's route contracts, Zod schemas, problem codes and event contracts in files of that folder, and re-export them from `index.ts`.
2. Add one line to the barrel `src/index.ts`, in alphabetical order: `export * from './<module>/index.js';`. That line is the only shared edit.
3. Name the module's problem codes in the folder as `export const <NAME>_PROBLEM_CODES = { ... } as const`, with upper snake case values. A code in `problem.ts` (the shared catalogue, `PROBLEM_CODES`) is for conditions every module can raise. A condition that only one module raises lives in that module's folder.
4. Write the tests beside the code (`src/<module>/*.test.ts`).

`src/barrel.test.ts` fails when the folder lines are not sorted, name a folder twice or miss a folder that has an `index.ts`, and when the same problem code is defined twice across folders. Do not set `merge=union` on the barrel: a union merge can silently produce a duplicate or broken line.

## Adding a contract

Define the Zod schema, add a `defineRoute(...)` entry in `routes.ts`, and append
it to `ALL_ROUTES`. The API's `@Route(contract)` decorator and the generated
OpenAPI document both read the same entry, so they cannot drift apart. A test in
the API checks that every contract has a live route.

## Dashboard widget contracts

`src/dashboards/` holds the widget definition, the catalogue W01 to W45 and the registry
(dashboards design §2.1, slice S0). A definition has no data provider yet. To add a widget,
add a `widget(...)` row to the catalogue file for its scope, add its owner's entry to
`commercial-audience.ts` if it reads contract money (CON), and run the tests. The registry
fails with `WIDGET_REGISTRY_INVALID` and lists every violation (`lintWidgetCatalogue`), for
example `PERMISSION_UNKNOWN W05` or `RESULT_UNSCOPED_TOTAL W33 totalRfis`. Every result leaf
needs `annotate(schema, { sensitivity })`. The API passes `PERMISSIONS` from `@pm/policy` to
`createWidgetRegistry` at start-up.

## Where to look when it breaks

An OpenAPI problem is almost always a schema that cannot be represented in JSON
Schema (the builder falls back to `any` for those). Run
`pnpm --filter @pm/contracts test` and inspect `buildOpenApiDocument(ALL_ROUTES, ...)`.
