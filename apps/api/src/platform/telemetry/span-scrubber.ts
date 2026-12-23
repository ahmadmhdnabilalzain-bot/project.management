import type { Attributes } from '@opentelemetry/api';
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import type { ReadableSpan, SpanExporter, TimedEvent } from '@opentelemetry/sdk-trace';
import type { InstrumentationScope } from '@opentelemetry/core';
import { filterAttributes, isBlockedValue } from '../redaction/index.js';
import { librarySpanName } from './library-span-names.js';
import { type ReportScrubFailure, reportScrubFailure } from './scrub-failure.js';
import { sanitizeSpanName } from './span-name.js';

/** Called with the number of attributes removed from one span, so a counter can follow it. */
export type OnAttributesDropped = (count: number) => void;

const EVENT_NAME = /^[a-z][a-z0-9_.-]{0,63}$/;
const FALLBACK_EVENT_NAME = 'event';
const SCOPE_NAME = /^[@A-Za-z0-9/_.-]{1,100}$/;
const SCOPE_VERSION = /^[0-9A-Za-z.+_-]{1,40}$/;
const FALLBACK_SCOPE_NAME = 'unknown';

/** An event name is a short fixed word (`exception`); anything else becomes `event`. */
export function sanitizeEventName(name: string): string {
  return EVENT_NAME.test(name) && !isBlockedValue(name) ? name : FALLBACK_EVENT_NAME;
}

/**
 * The instrumentation scope is a package name and version. Resource attributes need no scrubbing:
 * `buildResource` takes only config values (the role, the client, version and commit, a random
 * instance id and the deployment profile), never request data.
 */
export function sanitizeScope(scope: InstrumentationScope): InstrumentationScope {
  const name =
    SCOPE_NAME.test(scope.name) && !isBlockedValue(scope.name) ? scope.name : FALLBACK_SCOPE_NAME;
  const version =
    scope.version !== undefined &&
    SCOPE_VERSION.test(scope.version) &&
    !isBlockedValue(scope.version)
      ? scope.version
      : undefined;
  return version === undefined ? { name } : { name, version };
}

function scrubEvent(event: TimedEvent, onDropped: OnAttributesDropped): TimedEvent {
  // An `exception` event keeps `exception.type` (declared) and loses the message and stack,
  // which are not on the allow-list: they stay in the scrubbed log, found by requestId.
  const { attributes, dropped } = filterAttributes(event.attributes ?? {});
  onDropped(dropped);
  return { ...event, name: sanitizeEventName(event.name), attributes };
}

function scrubAttributeMap(attributes: Attributes | undefined, onDropped: OnAttributesDropped) {
  const { attributes: kept, dropped } = filterAttributes(attributes ?? {});
  onDropped(dropped);
  return kept;
}

/**
 * Returns a sanitised view of a finished span. The original is never mutated: the copy inherits
 * every method from the span (`spanContext()` and the rest) through its prototype and overrides
 * only what could carry data (ADR-0018 O6 layer 2, proven in the V21 spike).
 *
 * Applies to the name, attributes, events (names too), links, the instrumentation scope and the
 * status message.
 */
export function scrubSpan(span: ReadableSpan, onDropped: OnAttributesDropped): ReadableSpan {
  const known = librarySpanName(span.instrumentationScope.name, span.name);
  const attributes =
    known?.operation === undefined
      ? span.attributes
      : { ...span.attributes, 'db.operation.name': known.operation };
  return Object.create(span, {
    name: { value: known?.name ?? sanitizeSpanName(span.name), enumerable: true },
    attributes: { value: scrubAttributeMap(attributes, onDropped), enumerable: true },
    events: { value: span.events.map((event) => scrubEvent(event, onDropped)), enumerable: true },
    links: {
      value: span.links.map((link) => ({
        ...link,
        attributes: scrubAttributeMap(link.attributes, onDropped),
      })),
      enumerable: true,
    },
    instrumentationScope: { value: sanitizeScope(span.instrumentationScope), enumerable: true },
    // The status message can echo a value (for example a database error): keep the code only.
    status: { value: { code: span.status.code }, enumerable: true },
  }) as ReadableSpan;
}

/**
 * The exporter every span passes through before the real exporter sees it. Deny by default:
 * a failure while scrubbing a span drops that span rather than exporting it unscrubbed.
 */
export class ScrubbingSpanExporter implements SpanExporter {
  constructor(
    private readonly inner: SpanExporter,
    private readonly onDropped: OnAttributesDropped = () => undefined,
    private readonly reportFailure: ReportScrubFailure = reportScrubFailure,
    /** Called once per failed export or scrub failure; feeds `pm.telemetry.export_failures`. */
    private readonly onExportFailure: () => void = () => undefined,
  ) {}

  /** A callback that throws must never escape `export()` or turn a clean span into a dropped one. */
  private readonly safeDropped = (count: number): void => {
    try {
      this.onDropped(count);
    } catch (error) {
      this.safeReport(error);
    }
  };

  private safeReport(error: unknown): void {
    this.safeFailed();
    try {
      this.reportFailure(error);
    } catch {
      // Nothing is left to tell: the data is already dropped, and the caller is not to be hurt.
    }
  }

  private safeFailed(): void {
    try {
      this.onExportFailure();
    } catch {
      // A counter that throws must not turn a failed export into a crash.
    }
  }

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    const scrubbed: ReadableSpan[] = [];
    for (const span of spans) {
      try {
        scrubbed.push(scrubSpan(span, this.safeDropped));
      } catch (error) {
        this.safeDropped(1);
        this.safeReport(error);
      }
    }
    try {
      this.inner.export(scrubbed, (result) => {
        if (result.code === ExportResultCode.FAILED) {
          this.safeFailed();
        }
        resultCallback(result);
      });
    } catch (error) {
      // The inner exporter threw before it could call back: the batch processor must still hear.
      this.safeReport(error);
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  async forceFlush(): Promise<void> {
    await this.inner.forceFlush?.();
  }
}
