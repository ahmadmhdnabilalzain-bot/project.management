import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import {
  AggregationTemporality,
  type InstrumentType,
  type MetricData,
  type PushMetricExporter,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { type ReportScrubFailure, reportScrubFailure } from '../scrub-failure.js';
import { sanitizeScope } from '../span-scrubber.js';
import { filterMetricAttributes } from './filter.js';
import { isMetricName } from './registry.js';
import type { OnMetricAttributesDropped } from './views.js';

function scrubMetric(metric: MetricData, onDropped: OnMetricAttributesDropped): MetricData {
  const dataPoints = metric.dataPoints.map((point) => {
    const { attributes, dropped } = filterMetricAttributes(
      metric.descriptor.name,
      point.attributes,
    );
    onDropped(dropped);
    return { ...point, attributes };
  });
  return { ...metric, dataPoints } as MetricData;
}

/**
 * Returns a copy of the batch with only registered metrics, and on each data point only declared
 * attributes with valid values. The views already do this inside the SDK; this is the independent
 * second control at the edge (ADR-0018 O6 layer 3), and the only one that removes a metric whose
 * name is not registered (for example one an instrumentation library creates on its own).
 */
export function scrubResourceMetrics(
  batch: ResourceMetrics,
  onDropped: OnMetricAttributesDropped,
): ResourceMetrics {
  return {
    ...batch,
    scopeMetrics: batch.scopeMetrics
      .map((scope) => ({
        ...scope,
        scope: sanitizeScope(scope.scope),
        metrics: scope.metrics
          .filter((metric) => isMetricName(metric.descriptor.name))
          .map((metric) => scrubMetric(metric, onDropped)),
      }))
      .filter((scope) => scope.metrics.length > 0),
  };
}

export class ScrubbingMetricExporter implements PushMetricExporter {
  constructor(
    private readonly inner: PushMetricExporter,
    private readonly onDropped: OnMetricAttributesDropped = () => undefined,
    private readonly reportFailure: ReportScrubFailure = reportScrubFailure,
    /** Called once per failed export or scrub failure; feeds `pm.telemetry.export_failures`. */
    private readonly onExportFailure: () => void = () => undefined,
  ) {}

  selectAggregationTemporality(type: InstrumentType): AggregationTemporality {
    return this.inner.selectAggregationTemporality?.(type) ?? AggregationTemporality.CUMULATIVE;
  }

  export(metrics: ResourceMetrics, resultCallback: (result: ExportResult) => void): void {
    let scrubbed: ResourceMetrics;
    try {
      scrubbed = scrubResourceMetrics(metrics, this.onDropped);
    } catch (error) {
      // Deny by default: a batch that cannot be scrubbed is not exported, and the failure is surfaced.
      this.onDropped(1);
      this.fail(error);
      resultCallback({ code: ExportResultCode.FAILED });
      return;
    }
    try {
      this.inner.export(scrubbed, (result) => {
        if (result.code === ExportResultCode.FAILED) {
          this.countFailure();
        }
        resultCallback(result);
      });
    } catch (error) {
      this.fail(error);
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  private countFailure(): void {
    try {
      this.onExportFailure();
    } catch {
      // A counter that throws must not turn a failed export into a crash.
    }
  }

  private fail(error: unknown): void {
    this.countFailure();
    try {
      this.reportFailure(error);
    } catch {
      // Nothing is left to tell; the batch is already not exported.
    }
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }
}
