import {
  createLazyRoute,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAppRouter } from './router';
import {
  buildFeatureRoutes,
  discoverRouteEntries,
  PROJECT_GROUP_PATH,
  type RouteEntry,
} from './route-entries';

const FEATURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'features');

const fake = (id: string, scope: RouteEntry['scope'], path: string): RouteEntry => ({
  id,
  moduleId: 'health',
  scope,
  path,
  load: () => Promise.resolve(createLazyRoute('/')({})),
});

const pathsOf = (entries: readonly RouteEntry[]): string[] => {
  const router = createRouter({
    routeTree: buildFeatureRoutes(createRootRoute(), entries),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  return Object.keys(router.routesByPath).sort();
};

/** Static `import`/`export ... from` statements that are not `import type`, including a bare `import './page'`. */
function nonTypeStaticImports(source: string): string[] {
  const withFrom = source.match(/^\s*(import|export)\s[^(]*?\sfrom\s+['"][^'"]+['"]/gm) ?? [];
  const bare = source.match(/^\s*import\s+['"][^'"]+['"]/gm) ?? [];
  return [...withFrom, ...bare]
    .map((statement) => statement.trim())
    .filter((statement) => !/^import\s+type\s/.test(statement));
}

describe('nonTypeStaticImports', () => {
  it.each([
    ['a named import', "import { Page } from './page';"],
    ['a default import', "import Page from './page';"],
    ['a bare side-effect import', "import './page';"],
    ['a re-export', "export * from './page';"],
    ['a named re-export', "export { Page } from './page';"],
  ])('flags_%s', (_name, source) => {
    expect(nonTypeStaticImports(source)).toHaveLength(1);
  });

  it.each([
    ['a type import', "import type { RouteEntry } from '../../app/route-entries';"],
    ['a dynamic import', "load: async () => (await import('./route.lazy')).lazyRoute,"],
    ['a comment', "// import './page' is not allowed here"],
  ])('allows_%s', (_name, source) => {
    expect(nonTypeStaticImports(source)).toEqual([]);
  });
});

describe('route entries', () => {
  it('never_import_anything_statically_but_types', () => {
    const offenders: string[] = [];
    for (const feature of readdirSync(FEATURES, { withFileTypes: true })) {
      if (!feature.isDirectory()) continue;
      const file = join(FEATURES, feature.name, 'route-entry.ts');
      let source: string;
      try {
        source = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const statement of nonTypeStaticImports(source)) {
        offenders.push(`${feature.name}: ${statement}`);
      }
    }
    expect(
      offenders,
      'a route entry may only `import type`; load the page with `import()` so it stays in its lazy chunk',
    ).toEqual([]);
  });

  it('are_found_for_every_feature_that_has_one', () => {
    expect(discoverRouteEntries().map((entry) => entry.id)).toEqual([
      'attendance',
      'attendance-day',
      'attendance-devices',
      'attendance-muster',
      'attendance-review',
      'blocker',
      'blocker-edit',
      'blocker-new',
      'blockers',
      'company-expiry',
      'company-papers',
      'company-pay-runs',
      'company-pay-terms',
      'company-people',
      'company-person',
      'contract',
      'contracts',
      'dashboard',
      'document-control',
      'document-control-add',
      'document-control-drawing',
      'home',
      'inspection',
      'meeting',
      'meeting-series',
      'meetings',
      'org-chart',
      'payment-claim',
      'payment-claims',
      'progress',
      'progress-import',
      'project-dashboard',
      'quality',
      'responsibility',
      'rfi',
      'rfis',
      'set-up',
      'set-up-companies',
      'set-up-company',
      'set-up-participant',
      'set-up-project',
      'set-up-projects',
      'site-settings',
      'site-weather',
      'status',
      'submittal',
      'submittals',
    ]);
  });

  it('keep_the_existing_urls_working', () => {
    const paths = Object.keys(createAppRouter().routesByPath);
    expect(paths).toEqual(expect.arrayContaining(['/', '/status']));
  });

  it('mount_project_routes_under_the_project_group_and_app_routes_at_the_root', () => {
    const paths = pathsOf([fake('rfis', 'project', 'rfis'), fake('settings', 'app', '/settings')]);
    expect(paths).toEqual(expect.arrayContaining([`${PROJECT_GROUP_PATH}/rfis`, '/settings']));
    expect(paths).not.toContain('/rfis');
  });

  it('refuse_a_duplicate_id', () => {
    expect(() => pathsOf([fake('a', 'app', '/a'), fake('a', 'app', '/b')])).toThrow(
      /registered twice/,
    );
  });

  it('refuse_two_entries_for_one_path', () => {
    expect(() => pathsOf([fake('a', 'app', '/same'), fake('b', 'app', '/same')])).toThrow(
      /claimed by two/,
    );
  });

  it('refuse_a_path_that_does_not_fit_its_scope', () => {
    expect(() => pathsOf([fake('a', 'app', 'relative')])).toThrow(/absolute path/);
    expect(() => pathsOf([fake('a', 'project', '/absolute')])).toThrow(/relative to the group/);
  });
});
