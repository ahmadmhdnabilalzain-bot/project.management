import { metrics, type Meter } from '@opentelemetry/api';
import { createCounter } from '../../../platform/telemetry/metrics/instruments.js';
import type { REFRESH_RESULTS } from '../../../platform/telemetry/metrics/label-sets.js';

export type RefreshResult = (typeof REFRESH_RESULTS)[number];

/** Refresh successes are not audited (ADR-0011 D5): `pm.auth.refresh` counts every call instead. */
export function createRefreshRecorder(
  meter: Meter = metrics.getMeter('pm.auth'),
): (result: RefreshResult) => void {
  const counter = createCounter(meter, 'pm.auth.refresh');
  return (result) => {
    counter.add(1, { 'pm.refresh.result': result });
  };
}
