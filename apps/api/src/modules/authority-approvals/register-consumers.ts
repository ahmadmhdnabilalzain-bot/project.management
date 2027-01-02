import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { penaltyAmountReadersConsumer } from './penalties/amount-readers.consumer.js';

/** The consumers of authority approvals. None while the module is off. */
export function authorityConsumers(
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('authority-approvals')) return [];
  const grants = new RecordGrantService(new AuditWriter());
  return [penaltyAmountReadersConsumer({ database, grants })];
}
