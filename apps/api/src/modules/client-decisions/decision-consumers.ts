import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { decisionDueOnBaselineConsumer } from './due-on-baseline.consumer.js';
import { decisionReadersOnActivationConsumer } from './readers-on-activation.consumer.js';

/** What follows events for decisions: who reads them, and their dates. None while it is off. */
export function decisionConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('client-decisions')) return [];
  const audit = new AuditWriter();
  const grants = new RecordGrantService(audit);
  return [
    decisionReadersOnActivationConsumer({ database, grants, logger }),
    decisionDueOnBaselineConsumer({ database, audit, logger }),
  ];
}
