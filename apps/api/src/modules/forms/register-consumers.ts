import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { formReadersOnActivationConsumer } from './submissions/share-on-activation.consumer.js';

/** The consumers of the filled-in forms. None while the forms are off. */
export function formConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('forms')) return [];
  const grants = new RecordGrantService(new AuditWriter());
  return [formReadersOnActivationConsumer({ database, grants, logger })];
}
