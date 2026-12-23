import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { DeferredDocumentJobs } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { type DeferredMail, submittalSendConsumer } from './send.consumer.js';

/** None while document control is off: nothing is asked to be sent, and what waits stays. */
export function sendConsumers(
  switches: ModuleSwitches,
  documents: DeferredDocumentJobs,
  mail: DeferredMail,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) return [];
  return [submittalSendConsumer({ mail, storage: documents.storage, audit: new AuditWriter() })];
}
