import type { ModuleSwitches } from '@pm/contracts';
import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { createOverlayCompositor } from '../overlay/sandbox.js';
import { canonicalCopyConsumer } from './canonical-copy.consumer.js';
import type { DeferredDocumentJobs } from './deferred-document-jobs.js';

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
    canonicalCopyConsumer({
      compositor: createOverlayCompositor(),
      storage: jobs.storage,
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
  ];
}
