import { PRODUCT_MODULES, type ProductModule, type ProductModuleId } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { createAppNavRegistry } from './navigation';
import { discoverRouteEntries } from './route-entries';

/** Every page and navigation entry belongs to a product module, so switching it off hides it. */
describe('module of each page', () => {
  const routes = discoverRouteEntries();
  const navEntries = createAppNavRegistry().entries();

  it('names a module of the catalogue', () => {
    for (const { id, moduleId } of [...routes, ...navEntries]) {
      expect(Object.keys(PRODUCT_MODULES), id).toContain(moduleId);
    }
  });

  it('gives a navigation entry the module of the page it links to', () => {
    for (const entry of navEntries) {
      const route = routes.find(({ scope, path }) =>
        scope === 'app' ? entry.to === path : entry.to === `/projects/$projectId/${path}`,
      );
      expect(route?.moduleId, entry.id).toBe(entry.moduleId);
    }
  });

  // A required module is on whenever this one is, as `module-boundaries.test.ts` allows the server.
  it('puts a permission under the module that owns its resource, or one it requires', () => {
    for (const { id, moduleId, requiredPermission: project, companyPermission } of navEntries) {
      const requiredPermission = project ?? companyPermission;
      if (requiredPermission === undefined) continue;
      const own: ProductModule = PRODUCT_MODULES[moduleId];
      const required = own.kind === 'switchable' ? own.requires.map((needed) => needed.module) : [];
      const owned = [moduleId, ...required].flatMap<string>(
        (on) => PRODUCT_MODULES[on as ProductModuleId].resources,
      );
      for (const permission of [requiredPermission].flat()) {
        expect(owned, id).toContain(permission.split(':')[0]);
      }
    }
  });
});
