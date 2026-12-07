import {
  AggregationType,
  type IAttributesProcessor,
  type ViewOptions,
} from '@opentelemetry/sdk-metrics';
import { filterMetricAttributes } from './filter.js';
import { METRIC_REGISTRY, type MetricName } from './registry.js';

/** Called with the number of attributes a metric view removed. */
export type OnMetricAttributesDropped = (count: number) => void;

function attributesProcessor(
  name: MetricName,
  onDropped: OnMetricAttributesDropped,
): IAttributesProcessor {
  return {
    process: (incoming) => {
      const { attributes, dropped } = filterMetricAttributes(name, incoming);
      if (dropped > 0) {
        onDropped(dropped);
      }
      return attributes;
    },
  };
}

/**
 * One view per registered metric (ADR-0018 O8): the attribute allow-list with closed values,
 * an explicit series bound (the SDK default of 2,000 is too low for the HTTP histogram) and the
 * SLO-aligned buckets.
 */
export function buildMetricViews(
  onDropped: OnMetricAttributesDropped = () => undefined,
): ViewOptions[] {
  return (Object.keys(METRIC_REGISTRY) as MetricName[]).map((name) => {
    const definition = METRIC_REGISTRY[name];
    return {
      instrumentName: name,
      attributesProcessors: [attributesProcessor(name, onDropped)],
      aggregationCardinalityLimit: 'seriesLimit' in definition ? definition.seriesLimit : 2_000,
      ...('boundaries' in definition
        ? {
            aggregation: {
              type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
              options: { boundaries: [...definition.boundaries] },
            },
          }
        : {}),
    };
  });
}
