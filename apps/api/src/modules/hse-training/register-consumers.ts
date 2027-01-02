import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { inductionStateConsumer } from './induction-state.consumer.js';

export function trainingConsumers(
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('hse-training')) return [];
  const grants = new RecordGrantService(new AuditWriter());
  return [inductionStateConsumer({ database, grants })];
}
