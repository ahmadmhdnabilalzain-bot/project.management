import { lazy, Suspense } from 'react';
import type { ShowcaseShell } from '../../config/showcase-shell';

const Menu = lazy(() => import('./menu').then((m) => ({ default: m.ShowcaseMenu })));

export const LazyShowcaseMenu: ShowcaseShell['ShowcaseMenu'] = (props) => (
  <Suspense fallback={null}>
    <Menu {...props} />
  </Suspense>
);
