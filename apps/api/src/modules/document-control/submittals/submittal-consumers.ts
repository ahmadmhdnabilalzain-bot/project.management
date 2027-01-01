import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { instructionReadersOnActivationConsumer } from '../correspondence/readers-on-activation.consumer.js';
import { rfiReadersOnActivationConsumer } from '../rfis/readers-on-activation.consumer.js';
import { submittalReadersOnActivationConsumer } from './readers-on-activation.consumer.js';

/** What gives a company the records it reads. None while document control is off. */
export function submittalConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('document-control')) return [];
  const deps = { database, grants: new RecordGrantService(new AuditWriter()), logger };
  return [
    submittalReadersOnActivationConsumer(deps),
    rfiReadersOnActivationConsumer(deps),
    instructionReadersOnActivationConsumer(deps),
  ];
}
