import type { ProductModuleId } from '@pm/contracts';
import { createRoute, type AnyRoute, type LazyRoute } from '@tanstack/react-router';
import { showcaseRouteEntries } from 'virtual:showcase';
import { ProjectHomePage, ProjectLayout } from './project-layout';

/**
 * One screen of a feature, declared in `features/<name>/route-entry.ts` as `export const routeEntry`
 * (a list when the feature has several).
 * A feature adds that file (and its lazy route file) and never edits `router.tsx`.
 *
 * - `scope: 'project'` mounts the route under the project group `/projects/$projectId/`, so
 *   `path` is relative (`'rfis'` becomes `/projects/$projectId/rfis`).
 * - `scope: 'app'` mounts it at the root, so `path` is absolute (`'/status'`).
 * - `load` returns the route's lazy file (`createLazyRoute('<full path>')`). It must be a dynamic
 *   `import()`: a route entry never imports a page statically, or the page would leave its lazy
 *   chunk and land in the initial bundle (`route-entries.test.ts` enforces this).
 */
export interface RouteEntry {
  /** Unique and stable, e.g. `rfis`. */
  readonly id: string;
  /** The product module of the page: switched off, the route shows "not found". */
  readonly moduleId: ProductModuleId;
  readonly scope: 'app' | 'project';
  readonly path: string;
  readonly load: () => Promise<LazyRoute<AnyRoute>>;
}

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    readonly moduleId?: ProductModuleId;
  }
}

export const PROJECT_GROUP_PATH = '/projects/$projectId';

/** Every `features/<name>/route-entry.ts`, discovered at build time, sorted by id. */
export function discoverRouteEntries(): readonly RouteEntry[] {
  const modules = import.meta.glob<RouteEntry | readonly RouteEntry[]>(
    '../features/*/route-entry.ts',
    { eager: true, import: 'routeEntry' },
  );
  // A feature with several screens exports a list.
  return [...Object.values(modules).flat(), ...showcaseRouteEntries].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

function assertValid(entries: readonly RouteEntry[]): void {
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`Route entry "${entry.id}" is registered twice.`);
    ids.add(entry.id);
    const full = entry.scope === 'project' ? `${PROJECT_GROUP_PATH}/${entry.path}` : entry.path;
    if (paths.has(full)) throw new Error(`Route path "${full}" is claimed by two route entries.`);
    paths.add(full);
    if (entry.scope === 'app' && !entry.path.startsWith('/')) {
      throw new Error(`App route "${entry.id}" needs an absolute path, got "${entry.path}".`);
    }
    if (entry.scope === 'project' && entry.path.startsWith('/')) {
      throw new Error(
        `Project route "${entry.id}" needs a path relative to the group, got "${entry.path}".`,
      );
    }
  }
}

/**
 * Attaches the entries under the root: app routes directly, project routes inside the project
 * group. The group loads the project and shows its front page at its own address.
 */
export function buildFeatureRoutes(
  rootRoute: AnyRoute,
  entries: readonly RouteEntry[],
  /** Routes of the app itself that belong to no feature, such as the public sign-in pages. */
  extraRoutes: readonly AnyRoute[] = [],
): AnyRoute {
  assertValid(entries);
  const projectGroup = createRoute({
    getParentRoute: () => rootRoute,
    path: PROJECT_GROUP_PATH,
    component: ProjectLayout,
  });
  const projectHome = createRoute({
    getParentRoute: () => projectGroup,
    path: '/',
    component: ProjectHomePage,
  });
  const appRoutes = entries
    .filter((entry) => entry.scope === 'app')
    .map((entry) =>
      createRoute({
        getParentRoute: () => rootRoute,
        path: entry.path,
        staticData: { moduleId: entry.moduleId },
      }).lazy(entry.load),
    );
  const projectRoutes = entries
    .filter((entry) => entry.scope === 'project')
    .map((entry) =>
      createRoute({
        getParentRoute: () => projectGroup,
        path: entry.path,
        staticData: { moduleId: entry.moduleId },
      }).lazy(entry.load),
    );
  return rootRoute.addChildren([
    ...extraRoutes,
    ...appRoutes,
    projectGroup.addChildren([projectHome, ...projectRoutes]),
  ]);
}
