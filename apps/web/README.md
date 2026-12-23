# @pm/web

React/Vite web client: the app shell every R1 module plugs into. English and
Arabic (full RTL), server-side sign-in, typed API client. Stack and rationale:
[ADR-0004](../../docs/decisions/0004-technology-stack-modular-monolith.md),
[ADR-0005](../../docs/decisions/0005-tenancy-access-model-and-data-residency.md).
> Sign-in is the server's (ADR-0011): the API runs it and keeps the session in an HttpOnly cookie, so the browser holds no token. `features/auth` asks `GET /api/auth/session`, sends a person without a session to `/api/auth/login?return_to=…`, and shows the company chooser, `/signed-out` and `/login-failed`. A project screen reads its name and permissions from `GET /api/auth/projects/{projectId}`.
>
> A step-up refused by a limit offers only "Close" until the wait has passed, then the sign-in again. The end of the wait is kept in session storage, so a reload does not start it again. An action held back meanwhile waits too.

Setup, configuration and troubleshooting: the **Web app** section of
[docs/development.md](../../docs/development.md).

## Run

```bash
pnpm --filter @pm/web dev        # http://127.0.0.1:5173; signing in needs the API and Keycloak
pnpm --filter @pm/web test       # unit + accessibility (axe, LTR and RTL)
pnpm --filter @pm/web e2e        # Playwright, over a fake API at the network edge
# It starts its own dev server; E2E_REUSE_SERVER=1 reuses the one you have running.
pnpm --filter @pm/web build      # type-check, bundle, then the 200 KB gzip budget check
```

## Structure

```text
src/
  main.tsx               entry point: validate config, build services, render
  app/                   router (lazy routes, 404, error boundaries), providers, navigation registry wiring
  routes/                one `<name>.lazy.tsx` per page (its code and strings load on demand), plus the 404 page
  components/ui/         the UI kit (see below); import from `components/ui` only
  config/                the only module that reads import.meta.env (Zod, fail fast)
  features/<feature>/    one folder per feature: auth/, dashboard/ (My work), status/
  shell/                 frame: top bar, project switcher, side navigation, nav registry, language switch, user menu
  api/                   typed client driven by the @pm/contracts route contracts
  i18n/                  i18next setup, language persistence, Intl formatters, lazy feature namespaces
  locales/{en,ar}/       one JSON namespace per feature; a test keeps keys in step
  observability/         structured JSON logger (the only module that touches console)
  styles/                Tailwind v4 theme tokens (`@theme`) and self-hosted fonts
scripts/                 build/lint guards: bundle budget, physical-direction check
e2e/                     Playwright against the dev stack (local only): sign-in, and the frame in LTR and RTL
```

## Adding a page

1. Create `src/features/<name>/<name>-page.tsx`. Start it with `<PageHeader title=... />` (it renders the page's one `<h1>`) and call `useDocumentTitle`.
2. Create `src/routes/<name>.lazy.tsx` with `createLazyRoute('/<path>')({ component: withNamespace('<name>', { en, ar }, Page) })`, and add the route in `src/app/router.tsx` with `createRoute({...}).lazy(...)`. The page, its strings and its error boundary and pending skeleton (router defaults) are then outside the initial bundle.
3. Add `src/features/<name>/nav-entry.ts` exporting `navEntry` (see **Navigation**). No layout file changes.
4. Add its strings to `src/locales/en/<name>.json` and `src/locales/ar/<name>.json`, and add the namespace type to `LazyNamespaces` in `src/i18n/resources.ts`. Navigation labels go in the `shell` namespace (`nav.<name>`) because the navigation renders before any feature loads.
5. Use logical utilities only (`ms-`, `pe-`, `text-start`, ...). `pnpm lint` fails on `ml-`, `pr-`, `left-` and the like.
6. Call the API through `useApiClient().call(route)` with a route from `@pm/contracts`; never `fetch` directly. Show failures with `ErrorState`, loading with `Skeleton` or a button's `isLoading`, and empty lists with `EmptyState`.

## Navigation

The side navigation shows only registered entries. A feature adds one file, `features/<name>/nav-entry.ts`:

```ts
export const navEntry: NavEntry = {
  id: 'rfis',
  labelKey: 'nav.rfis',        // key in the `shell` locale files
  icon: RfiIcon,               // a component taking `className`
  to: '/rfis',
  requiredPermission: 'rfi:read', // optional; hidden unless `useCan()` grants it
  order: NAV_ORDER.module,
};
```

`app/navigation.ts` collects every `features/*/nav-entry.ts` with `import.meta.glob`. Keep that file free of page imports so pages stay in their lazy chunks. Permissions only decide what is shown; the server enforces them. The permissions of a project come from `GET /api/auth/projects/{projectId}`. Until they load the default denies, so an entry that names a permission stays hidden. The project switcher reads the signed-in person's projects through `useProjects()` (`shell/projects.ts`).

## UI kit

`src/components/ui/` is the single entry point (`import { Button } from '../../components/ui'`). Everything is keyboard-operable, labelled, RTL-safe (logical classes only) and takes already-translated strings; the kit's own copy lives in the `common` and `ui` namespaces.

| Piece | Use it for |
| --- | --- |
| `Button`, `buttonStyles` | Actions. `variant` (`primary`, `secondary`, `danger`, `ghost`), `size`, `isLoading` (busy, ignores clicks, stays focusable). `buttonStyles()` styles a router `<Link>` as a button. |
| `IconButton` | Icon-only actions. `label` is required by its type and becomes the accessible name. |
| `TextField`, `Select` | Form controls with `label`, `hint`, `error` and `required`. Ids, `aria-describedby`, `aria-invalid` and a polite live error region are wired for you. `Select` is a native `<select>`. |
| `Card` | A bordered surface; with `title` it is a labelled region. |
| `DataTable` | Semantic `<table>` with caption, sortable headers (`aria-sort`, controlled `sort` and `onSortChange`), loading skeleton rows, empty state, `align: 'end'` for numbers. |
| `Badge` | A status pill. Always put the status in words; colour only reinforces it. |
| `EmptyState`, `ErrorState`, `Skeleton` | The three non-data states of every view. `ErrorState` shows the RFC 9457 problem `title` and the request id of an `ApiError`, never messages or stacks. |
| `PageHeader` | Title (`<h1>`), breadcrumbs, description and an actions slot. |
| `Dialog` | Native `<dialog>`: modal, Escape and backdrop close, focus moves in and returns to the opener. The caller owns `isOpen`. |

Design tokens are in `src/styles/index.css` (`@theme`): colour palette (every text pair meets WCAG 2.2 AA 4.5:1, control borders use `line-strong` for 3:1), 4px spacing step, type scale with line heights, radius and shadow roles, and a self-hosted IBM Plex Sans plus Alexandria (Arabic) font stack. Use the tokens (`bg-brand-700`, `text-ink-muted`, `rounded-control`), not literals.

## Debugging

- Client logs are one JSON object per line (`service: "pm-web"`) in the browser console. Failed API calls log `operation`, `requestId`, `code`, `status` and `durationMs`; search the API logs for the same `requestId`.
- Every API call sends `X-Request-Id`; the API echoes it in responses and in Problem Details, and the error screens show it as "Reference".
- Re-run a failing e2e test with traces: `pnpm --filter @pm/web e2e --trace on`.
