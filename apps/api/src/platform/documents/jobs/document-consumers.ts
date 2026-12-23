import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../audit/audit-writer.js';
import { Outbox } from '../../events/outbox.js';
import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { createOverlayCompositor } from '../overlay/sandbox.js';
import { canonicalCopyConsumer } from './canonical-copy.consumer.js';
import type { DeferredDocumentJobs } from './deferred-document-jobs.js';
import { documentRenderConsumer } from './document-render.consumer.js';
import { renderAgainConsumer } from './render-again.js';

/**
 * The consumers that make files. None while document control is off: its records take no upload,
 * and a job that was still queued stays queued until it is asked for again.
 */
export function documentConsumers(
  switches: ModuleSwitches,
  jobs: DeferredDocumentJobs,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) {
    return [];
  }
  return [
    renderAgainConsumer(new Outbox()),
    documentRenderConsumer({
      renderer: jobs.renderer,
      storage: jobs.storage,
      audit: new AuditWriter(),
    }),
    canonicalCopyConsumer({
      compositor: createOverlayCompositor(),
      storage: jobs.storage,
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
  ];
}
