import { PRODUCT_MODULES } from '@pm/contracts';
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

  it('puts a permission under the module that owns its resource', () => {
    for (const {
      id,
      moduleId,
      requiredPermission: project,
      requiredCompanyPermission,
    } of navEntries) {
      const requiredPermission = project ?? requiredCompanyPermission;
      if (requiredPermission === undefined) continue;
      const owned: readonly string[] = PRODUCT_MODULES[moduleId].resources;
      for (const permission of [requiredPermission].flat()) {
        expect(owned, id).toContain(permission.split(':')[0]);
      }
    }
  });
});
