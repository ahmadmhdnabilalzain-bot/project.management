/** What `virtual:showcase` is in the demo build (`vite-plugins/showcase.ts`). Keep it small. */
import type { ShowcaseShell } from '../../config/showcase-shell';
import { LazySubmittalPanel } from './lazy-submittal-panel';
import { useShowcaseEntries as useEntries } from './use-entries';

export const showcaseRouteEntries: ShowcaseShell['showcaseRouteEntries'] = [
  {
    id: 'showcase',
    // A core module: the one route serves every area, and each area checks its own module.
    moduleId: 'contracts',
    scope: 'project',
    path: 'preview/$',
    load: () => import('./preview-route.lazy').then((module) => module.Route),
  },
];

export const useShowcaseEntries: ShowcaseShell['useShowcaseEntries'] = useEntries;

export const ShowcaseSubmittalPanel: ShowcaseShell['ShowcaseSubmittalPanel'] = LazySubmittalPanel;
