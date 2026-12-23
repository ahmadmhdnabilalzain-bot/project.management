import type {
  Counter,
  Histogram,
  Meter,
  ObservableGauge,
  ObservableResult,
} from '@opentelemetry/api';
import {
  METRIC_REGISTRY,
  type MetricAttributes,
  type MetricName,
  type MetricNameOfKind,
} from './registry.js';

/** Counters and histograms are created only from names in the registry, with typed labels. */
export interface TypedHistogram<N extends MetricName> {
  record(value: number, attributes: MetricAttributes<N>): void;
}

export interface TypedCounter<N extends MetricName> {
  add(value: number, attributes: MetricAttributes<N>): void;
}

export interface TypedGaugeResult<N extends MetricName> {
  observe(value: number, attributes: MetricAttributes<N>): void;
}

function options(name: MetricName) {
  const definition = METRIC_REGISTRY[name];
  return {
    unit: definition.unit,
    description: definition.description,
    ...('boundaries' in definition
      ? { advice: { explicitBucketBoundaries: [...definition.boundaries] } }
      : {}),
  };
}

export function createHistogram<N extends MetricNameOfKind<'histogram'>>(
  meter: Meter,
  name: N,
): TypedHistogram<N> {
  const histogram: Histogram = meter.createHistogram(name, options(name));
  return {
    record: (value, attributes) => {
      histogram.record(value, { ...attributes });
    },
  };
}

export function createCounter<N extends MetricNameOfKind<'counter'>>(
  meter: Meter,
  name: N,
): TypedCounter<N> {
  const counter: Counter = meter.createCounter(name, options(name));
  return {
    add: (value, attributes) => {
      counter.add(value, { ...attributes });
    },
  };
}

/**
 * An observable gauge: `collect` is called at each export and reports every current value. One that
 * returns a promise is awaited by the export.
 */
export function createGauge<N extends MetricNameOfKind<'gauge'>>(
  meter: Meter,
  name: N,
  collect: (result: TypedGaugeResult<N>) => void | Promise<void>,
): ObservableGauge {
  const gauge = meter.createObservableGauge(name, options(name));
  gauge.addCallback((result: ObservableResult) =>
    collect({
      observe: (value, attributes) => {
        result.observe(value, { ...attributes });
      },
    }),
  );
  return gauge;
}
