import { lazy, Suspense } from 'react';
import type { ShowcaseShell } from '../../config/showcase-shell';

/** The panel and its data load only when a submittal is opened. */
const Panel = lazy(async () => {
  const [{ SubmittalPanel }, { systemsStrings }, { withNamespace }, { showcaseStrings }] =
    await Promise.all([
      import('./systems/submittal-panel'),
      import('./systems/locales'),
      import('../../i18n/lazy-namespace'),
      import('./locales'),
    ]);
  return {
    default: withNamespace(
      'showcase',
      showcaseStrings,
      withNamespace('showcase-systems', systemsStrings, SubmittalPanel),
    ),
  };
});

export const LazySubmittalPanel: ShowcaseShell['ShowcaseSubmittalPanel'] = (props) => (
  <Suspense fallback={null}>
    <Panel {...props} />
  </Suspense>
);
