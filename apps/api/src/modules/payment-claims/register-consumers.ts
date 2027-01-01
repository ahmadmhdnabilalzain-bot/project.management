import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { claimReadersOnActivationConsumer } from './readers-on-activation.consumer.js';

/** The consumers of the claim tracker. None while it is off. */
export function paymentClaimConsumers(
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('payment-claims')) return [];
  const audit = new AuditWriter();
  return [
    claimReadersOnActivationConsumer({ database, grants: new RecordGrantService(audit), audit }),
  ];
}
