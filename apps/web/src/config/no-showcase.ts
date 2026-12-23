/** What `virtual:showcase` is outside the demo build: nothing (`vite-plugins/showcase.ts`). */
import type { ShowcaseShell } from './showcase-shell';

export const showcaseRouteEntries: ShowcaseShell['showcaseRouteEntries'] = [];
export const useShowcaseEntries: ShowcaseShell['useShowcaseEntries'] = () => [];
export const ShowcaseSubmittalPanel: ShowcaseShell['ShowcaseSubmittalPanel'] = () => null;
export const ShowcaseMyTasks: ShowcaseShell['ShowcaseMyTasks'] = () => null;
export const loadShowcaseTiles: ShowcaseShell['loadShowcaseTiles'] = () => Promise.resolve([]);
