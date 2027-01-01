import { lazy, Suspense } from 'react';
import type { ShowcaseShell } from '../../config/showcase-shell';

/** The list and its data load only where it is shown. */
const Tasks = lazy(async () => {
  const [{ MyTasks }, { communicationStrings }, { withNamespace }, { showcaseStrings }] =
    await Promise.all([
      import('./communication/my-tasks'),
      import('./communication/locales'),
      import('../../i18n/lazy-namespace'),
      import('./locales'),
    ]);
  return {
    default: withNamespace(
      'showcase',
      showcaseStrings,
      withNamespace('showcase-communication', communicationStrings, MyTasks),
    ),
  };
});

export const LazyMyTasks: ShowcaseShell['ShowcaseMyTasks'] = () => (
  <Suspense fallback={null}>
    <Tasks />
  </Suspense>
);
