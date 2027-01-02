import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { DeferredFactorAdmin } from './factor-admin.js';
import { secondFactorResetConsumer } from './second-factor-reset.consumer.js';

/** Tenancy is core, so this is never off. */
export function secondFactorResetConsumers(
  switches: ModuleSwitches,
  admin: DeferredFactorAdmin,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('tenancy')) return [];
  return [secondFactorResetConsumer({ admin, audit: new AuditWriter(), outbox: new Outbox() })];
}
