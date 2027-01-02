import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { decisionReadersOnActivationConsumer } from './readers-on-activation.consumer.js';

/** What gives a company the decisions it reads. None while the module is off. */
export function decisionConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('client-decisions')) return [];
  const grants = new RecordGrantService(new AuditWriter());
  return [decisionReadersOnActivationConsumer({ database, grants, logger })];
}
