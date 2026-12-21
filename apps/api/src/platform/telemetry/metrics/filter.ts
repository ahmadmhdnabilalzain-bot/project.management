import type { Attributes } from '@opentelemetry/api';
import { isMetricName, isValidMetricValue, METRIC_REGISTRY } from './registry.js';

/** Set by the SDK on the overflow series when the cardinality limit is hit; alert A-13 reads it. */
export const OVERFLOW_ATTRIBUTE = 'otel.metric.overflow';

export interface FilteredMetricAttributes {
  readonly attributes: Attributes;
  /** Declared-key values rejected plus undeclared keys removed. */
  readonly dropped: number;
}

/**
 * Keeps the attributes a metric declares, and of those only the values its closed set or pattern
 * accepts. An unknown metric keeps nothing. Never throws, whatever the input.
 */
export function filterMetricAttributes(
  metricName: string,
  attributes: Attributes,
): FilteredMetricAttributes {
  const declared: readonly string[] = isMetricName(metricName)
    ? METRIC_REGISTRY[metricName].attributes
    : [];
  const kept: Attributes = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(attributes)) {
    if (key === OVERFLOW_ATTRIBUTE && value === true) {
      kept[key] = value;
    } else if (declared.includes(key) && isValidMetricValue(key, value)) {
      kept[key] = value;
    } else {
      dropped += 1;
    }
  }
  return { attributes: kept, dropped };
}
