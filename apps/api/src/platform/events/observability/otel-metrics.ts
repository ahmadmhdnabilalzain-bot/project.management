/**
 * OpenTelemetry binding of the event metrics port. Names and attributes come from the metric
 * registry (ADR-0018 O8): a name that is not declared there records nothing. With telemetry off
 * the meter is a no-op.
 */
import { metrics, type Attributes, type Histogram, type Meter } from '@opentelemetry/api';
import { METRIC_REGISTRY, type MetricName } from '../../telemetry/metrics/registry.js';
import type { EventMetrics } from './ports.js';

type Labels = Readonly<Record<string, string>>;

/** The port's short label names, as the registry declares them. */
const ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  consumer: 'pm.consumer',
  outcome: 'pm.outcome',
  reason: 'pm.reason',
  eventType: 'pm.event.type',
  queue: 'pm.queue',
  state: 'pm.state',
};

const toAttributes = (labels: Labels): Attributes =>
  Object.fromEntries(
    Object.entries(labels).map(([key, value]) => [ATTRIBUTE_NAMES[key] ?? key, value]),
  );

const isDeclared = (name: string): name is MetricName => Object.hasOwn(METRIC_REGISTRY, name);

export function createOtelEventMetrics(meter: Meter = metrics.getMeter('pm.events')): EventMetrics {
  const counters = new Map<string, (value: number, attributes: Attributes) => void>();
  const gauges = new Map<string, Map<string, { value: number; attributes: Attributes }>>();

  const counter = (name: MetricName) => {
    let add = counters.get(name);
    if (add === undefined) {
      const { unit, description } = METRIC_REGISTRY[name];
      const instrument = meter.createCounter(name, { unit, description });
      add = (value, attributes) => {
        instrument.add(value, attributes);
      };
      counters.set(name, add);
    }
    return add;
  };

  const histograms = new Map<string, Histogram>();

  const histogram = (name: MetricName) => {
    let found = histograms.get(name);
    if (found === undefined) {
      const definition = METRIC_REGISTRY[name];
      found = meter.createHistogram(name, {
        unit: definition.unit,
        description: definition.description,
        ...('boundaries' in definition
          ? { advice: { explicitBucketBoundaries: [...definition.boundaries] } }
          : {}),
      });
      histograms.set(name, found);
    }
    return found;
  };

  const series = (name: MetricName) => {
    let latest = gauges.get(name);
    if (latest === undefined) {
      const values = new Map<string, { value: number; attributes: Attributes }>();
      const { unit, description } = METRIC_REGISTRY[name];
      meter.createObservableGauge(name, { unit, description }).addCallback((result) => {
        values.forEach(({ value, attributes }) => {
          result.observe(value, attributes);
        });
      });
      gauges.set(name, values);
      latest = values;
    }
    return latest;
  };

  return {
    increment: (name, labels = {}, value = 1) => {
      if (isDeclared(name) && METRIC_REGISTRY[name].kind === 'counter') {
        counter(name)(value, toAttributes(labels));
      }
    },
    histogram: (name, value, labels = {}) => {
      if (isDeclared(name) && METRIC_REGISTRY[name].kind === 'histogram') {
        histogram(name).record(value, toAttributes(labels));
      }
    },
    gauge: (name, value, labels = {}) => {
      if (isDeclared(name) && METRIC_REGISTRY[name].kind === 'gauge') {
        const attributes = toAttributes(labels);
        series(name).set(JSON.stringify(attributes), { value, attributes });
      }
    },
  };
}
