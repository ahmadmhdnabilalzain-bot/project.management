/** What `virtual:showcase` is outside the demo build: nothing (`vite-plugins/showcase.ts`). */
import type { ShowcaseShell } from './showcase-shell';

export const showcaseRouteEntries: ShowcaseShell['showcaseRouteEntries'] = [];
export const useShowcaseEntries: ShowcaseShell['useShowcaseEntries'] = () => [];
export const loadShowcaseTiles: ShowcaseShell['loadShowcaseTiles'] = () => Promise.resolve([]);
