import type { ModuleSwitches } from '@pm/contracts';
import type { DeferredDocumentJobs } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { OverlayCompositor } from '../../../platform/documents/overlay/sandbox.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { measureSheetsConsumer } from './measure-sheets.consumer.js';

/** The consumers of the pins. None while document control is off. */
export function pinConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  jobs: DeferredDocumentJobs,
  compositor: OverlayCompositor,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) return [];
  return [
    measureSheetsConsumer({
      compositor,
      storage: jobs.storage,
      // Read when a job runs: the worker binds its storage after the consumers are built.
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
      logger,
    }),
  ];
}
