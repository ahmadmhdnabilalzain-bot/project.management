import { lazy, Suspense, type ReactNode } from 'react';
import { Skeleton } from '../ui';

/**
 * The chart chunk loads on demand (design dashboards §5.4): tiles, tables and lists paint first,
 * and a chart widget fetches its data in parallel with the chunk. Import charts from here, never
 * from `@pm/charts` directly, so none of them lands in the initial bundle.
 */
export const LazyLineChart = lazy(() =>
  import('@pm/charts').then((m) => ({ default: m.LineChart })),
);
export const LazyAreaChart = lazy(() =>
  import('@pm/charts').then((m) => ({ default: m.AreaChart })),
);
export const LazySCurveChart = lazy(() =>
  import('@pm/charts').then((m) => ({ default: m.SCurveChart })),
);
export const LazyBarChart = lazy(() => import('@pm/charts').then((m) => ({ default: m.BarChart })));

/**
 * Wraps a lazy chart. The placeholder holds the chart's aspect ratio, so the late chart causes no
 * layout shift, and says it is loading to assistive technology.
 */
export function ChartSuspense({
  loadingLabel,
  aspectRatio = 1.6,
  children,
}: {
  readonly loadingLabel: string;
  readonly aspectRatio?: number;
  readonly children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div role="status" style={{ aspectRatio: String(aspectRatio) }} className="w-full">
          <span className="sr-only">{loadingLabel}</span>
          <Skeleton className="h-full w-full" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
