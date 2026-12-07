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
      const statics = source.match(/^\s*(import|export)\s[^(]*?\sfrom\s+['"][^'"]+['"]/gm) ?? [];
      for (const statement of statics) {
        if (!/^\s*import\s+type\s/.test(statement))
          offenders.push(`${feature.name}: ${statement.trim()}`);
      }
    }
    expect(
      offenders,
      'a route entry may only `import type`; load the page with `import()` so it stays in its lazy chunk',
    ).toEqual([]);
  });

  it('are_found_for_every_feature_that_has_one', () => {
    expect(discoverRouteEntries().map((entry) => entry.id)).toEqual([
      'dashboard',
      'document-control',
      'quality',
      'status',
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
