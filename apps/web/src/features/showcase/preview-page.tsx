import { useParams } from '@tanstack/react-router';
import { createElement, lazy, Suspense, type ComponentType } from 'react';
import { Skeleton } from '../../components/ui/skeleton';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { NotFoundPage } from '../../routes/not-found-page';
import { AREAS, pagesFor } from './areas';
import type { Area, AreaPage, PageProps } from './define-area';
import { useViewer } from './viewer';

/** One lazy component per page, made once. */
const loaded = new Map<AreaPage, ComponentType<PageProps>>();
function componentOf(page: AreaPage): ComponentType<PageProps> {
  const known = loaded.get(page) ?? lazy(async () => ({ default: await page.load() }));
  loaded.set(page, known);
  return known;
}

/** `preview/<area>/<page>[/<record>]`: the area's page, if this person may see it. */
export function PreviewPage({ areas = AREAS }: { readonly areas?: readonly Area[] }) {
  const params: Readonly<Record<string, unknown>> = useParams({ strict: false });
  const splat = typeof params['_splat'] === 'string' ? params['_splat'] : '';
  const [areaId, slug, ...rest] = splat.split('/').filter(Boolean);
  const viewer = useViewer();
  const isEnabled = useIsModuleEnabled();
  if (!viewer) return <Skeleton />;
  const area = areas.find((a) => a.id === areaId && isEnabled(a.moduleId));
  const page = area && pagesFor(area, viewer).find((p) => p.slug === slug);
  if (!page) return <NotFoundPage />;
  const recordId = rest.join('/');
  return (
    <Suspense fallback={<Skeleton />}>
      {createElement(componentOf(page), { key: splat, ...(recordId ? { recordId } : {}) })}
    </Suspense>
  );
}
