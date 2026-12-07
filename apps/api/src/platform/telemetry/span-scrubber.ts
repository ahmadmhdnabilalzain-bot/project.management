import type { Attributes } from '@opentelemetry/api';
import type { ExportResult } from '@opentelemetry/core';
import type { ReadableSpan, SpanExporter, TimedEvent } from '@opentelemetry/sdk-trace';
import { filterAttributes } from '../redaction/index.js';
import { sanitizeSpanName } from './span-name.js';

/** Called with the number of attributes removed from one span, so a counter can follow it. */
export type OnAttributesDropped = (count: number) => void;

function scrubEvent(event: TimedEvent, onDropped: OnAttributesDropped): TimedEvent {
  // An `exception` event keeps `exception.type` (declared) and loses the message and stack,
  // which are not on the allow-list: they stay in the scrubbed log, found by requestId.
  const { attributes, dropped } = filterAttributes(event.attributes ?? {});
  onDropped(dropped);
  return { ...event, attributes };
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
 * Applies to the name, attributes, events, links and the status message.
 */
export function scrubSpan(span: ReadableSpan, onDropped: OnAttributesDropped): ReadableSpan {
  return Object.create(span, {
    name: { value: sanitizeSpanName(span.name), enumerable: true },
    attributes: { value: scrubAttributeMap(span.attributes, onDropped), enumerable: true },
    events: { value: span.events.map((event) => scrubEvent(event, onDropped)), enumerable: true },
    links: {
      value: span.links.map((link) => ({
        ...link,
        attributes: scrubAttributeMap(link.attributes, onDropped),
      })),
      enumerable: true,
    },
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
  ) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    const scrubbed: ReadableSpan[] = [];
    for (const span of spans) {
      try {
        scrubbed.push(scrubSpan(span, this.onDropped));
      } catch {
        this.onDropped(1);
      }
    }
    this.inner.export(scrubbed, resultCallback);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  async forceFlush(): Promise<void> {
    await this.inner.forceFlush?.();
  }
}
