# @pm/web

React/Vite web client: the app shell every R1 module plugs into. English and
Arabic (full RTL), Keycloak sign-in, typed API client. Stack and rationale:
[ADR-0004](../../docs/decisions/0004-technology-stack-modular-monolith.md),
[ADR-0005](../../docs/decisions/0005-tenancy-access-model-and-data-residency.md).
> `src/features/auth` will be replaced by a backend-for-frontend session per ADR-0011. Only `features/auth/*` and `main.tsx` may import `oidc-client-ts` or `react-oidc-context`; everything else uses `useSession()` and `AuthGate`. The `sessionStorage` sign-in request state (OIDC `state` and the PKCE verifier only, never tokens) goes away with it.

Setup, configuration and troubleshooting: the **Web app** section of
[docs/development.md](../../docs/development.md).

## Run

```bash
docker compose -f infra/docker/docker-compose.yml up -d --wait keycloak
pnpm --filter @pm/web dev        # http://127.0.0.1:5173
pnpm --filter @pm/web test       # unit + accessibility (axe, LTR and RTL)
pnpm --filter @pm/web e2e        # Playwright smoke, needs Keycloak, local only
pnpm --filter @pm/web build      # type-check, bundle, then the 200 KB gzip budget check
```

## Structure

```text
src/
  main.tsx               entry point: validate config, build services, render
  app/                   router (routes, 404, root error boundary) and providers
  config/                the only module that reads import.meta.env (Zod, fail fast)
  features/<feature>/    one folder per feature: auth/, dashboard/, status/
  shell/                 top bar, side navigation, language switch, user menu, skip link
  api/                   typed client driven by the @pm/contracts route contracts
  i18n/                  i18next setup, language persistence, Intl formatters
  locales/{en,ar}/       one JSON namespace per feature; a test keeps keys in step
  observability/         structured JSON logger (the only module that touches console)
  styles/                Tailwind v4 theme tokens and self-hosted fonts
scripts/                 build/lint guards: bundle budget, physical-direction check
e2e/                     Playwright smoke against the dev stack (local only)
```

## Adding a page

1. Create `src/features/<name>/<name>-page.tsx`; give it one `<h1>` and call `useDocumentTitle`.
2. Add its route in `src/app/router.tsx` and a link in `src/shell/side-nav.tsx`.
3. Add its strings to `src/locales/en/<name>.json` and `src/locales/ar/<name>.json`, and register the namespace in `src/i18n/resources.ts`.
4. Use logical utilities only (`ms-`, `pe-`, `text-start`, ...). `pnpm lint` fails on `ml-`, `pr-`, `left-` and the like.
5. Call the API through `useApiClient().call(route)` with a route from `@pm/contracts`; never `fetch` directly.

## Debugging

- Client logs are one JSON object per line (`service: "pm-web"`) in the browser console. Failed API calls log `operation`, `requestId`, `code`, `status` and `durationMs`; search the API logs for the same `requestId`.
- Every API call sends `X-Request-Id`; the API echoes it in responses and in Problem Details, and the error screens show it as "Reference".
- Re-run a failing e2e test with traces: `pnpm --filter @pm/web e2e --trace on`.
