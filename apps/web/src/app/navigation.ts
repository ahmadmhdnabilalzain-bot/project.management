import { createNavRegistry, type NavEntry, type NavRegistry } from '../shell/nav-registry';

/**
 * Every `features/<name>/nav-entry.ts` is picked up here, so a feature adds its navigation by
 * adding that one file and the layout never changes. Entry files must not import pages: that
 * would pull the page out of its lazy chunk and into the initial bundle.
 */
const entryModules = import.meta.glob<NavEntry | readonly NavEntry[]>(
  '../features/*/nav-entry.ts',
  {
    eager: true,
    import: 'navEntry',
  },
);

export function createAppNavRegistry(): NavRegistry {
  // A feature with several screens exports a list.
  return createNavRegistry(Object.values(entryModules).flat());
}
