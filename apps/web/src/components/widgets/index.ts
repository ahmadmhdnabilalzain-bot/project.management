// Widget kit: the single entry point (Standards §2). Import from `components/widgets`.
export { KpiTile, type DeltaDirection, type KpiDelta, type KpiTileProps } from './kpi-tile';
export {
  ChartSuspense,
  LazyAreaChart,
  LazyBarChart,
  LazyLineChart,
  LazySCurveChart,
} from './lazy-charts';
export {
  WidgetFrame,
  type WidgetFreshness,
  type WidgetFrameProps,
  type WidgetStaleness,
} from './widget-frame';
