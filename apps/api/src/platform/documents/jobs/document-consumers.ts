import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../audit/audit-writer.js';
import { Outbox } from '../../events/outbox.js';
import type { Turns } from '../../process/turns.js';
import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { DEFAULT_OVERLAY_LIMITS, type OverlayCompositor } from '../overlay/sandbox.js';
import type { TextReader } from '../text/index.js';
import { canonicalCopyConsumer } from './canonical-copy.consumer.js';
import type { DeferredDocumentJobs } from './deferred-document-jobs.js';
import { dxfConversionConsumer } from './dxf-conversion.consumer.js';
import { documentOcrConsumer } from './document-ocr.consumer.js';
import { documentTextConsumer } from './document-text.consumer.js';
import { documentRenderConsumer } from './document-render.consumer.js';
import { renderAgainConsumer } from './render-again.js';

/**
 * The consumers that make files. None while document control is off: its records take no upload,
 * and a job that was still queued stays queued until it is asked for again.
 */
export function documentConsumers(
  switches: ModuleSwitches,
  jobs: DeferredDocumentJobs,
  compositor: OverlayCompositor,
  reader: TextReader,
  turns: Turns,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) {
    return [];
  }
  return [
    renderAgainConsumer(new Outbox()),
    documentRenderConsumer({
      renderer: jobs.renderer,
      storage: jobs.storage,
      compositor,
      maxSourceBytes: DEFAULT_OVERLAY_LIMITS.maxOutputBytes ?? 0,
      audit: new AuditWriter(),
    }),
    dxfConversionConsumer({
      convert: jobs.convert,
      storage: jobs.storage,
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
    documentTextConsumer({
      reader,
      storage: jobs.storage,
      outbox: new Outbox(),
      get recogniseScans() {
        return jobs.recognisesScans;
      },
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
    documentOcrConsumer({
      recognise: jobs.recognise,
      turns,
      storage: jobs.storage,
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
    canonicalCopyConsumer({
      outbox: new Outbox(),
      compositor,
      storage: jobs.storage,
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
  ];
}
