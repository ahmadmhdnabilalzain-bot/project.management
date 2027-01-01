import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../../platform/database/deferred-database.js';
import type { DeferredDocumentJobs } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { type DeferredMail, submittalSendConsumer } from './send.consumer.js';

/** None while document control is off: nothing is asked to be sent, and what waits stays. */
export function sendConsumers(
  switches: ModuleSwitches,
  documents: DeferredDocumentJobs,
  mail: DeferredMail,
  database: DeferredDatabase,
  logger: EventLogger,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) return [];
  return [
    submittalSendConsumer({
      mail,
      storage: documents.storage,
      audit: new AuditWriter(),
      database,
      seats: seatReader(logger),
    }),
  ];
}
