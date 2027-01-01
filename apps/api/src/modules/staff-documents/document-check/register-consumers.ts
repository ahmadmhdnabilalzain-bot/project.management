import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { DeferredDocumentJobs } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { TextReader } from '../../../platform/documents/text/index.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { Turns } from '../../../platform/process/turns.js';
import { documentCheckConsumer } from './check.consumer.js';

/** None while the module of staff documents is off. */
export function staffDocumentConsumers(
  switches: ModuleSwitches,
  jobs: DeferredDocumentJobs,
  reader: TextReader,
  turns: Turns,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('staff-documents')) return [];
  return [
    documentCheckConsumer({
      reader,
      turns,
      recognise: jobs.recognise,
      storage: jobs.storage,
      audit: new AuditWriter(),
      get maxSourceBytes() {
        return jobs.maxSourceBytes;
      },
    }),
  ];
}
