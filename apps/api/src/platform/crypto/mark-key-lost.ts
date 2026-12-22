import { z } from 'zod';
import type { AuditWriter } from '../audit/audit-writer.js';
import { KEY_AUDIT_ACTIONS } from './key-events.js';
import type { KeyHolders } from './key-holders.js';
import { CANARY_HOLDER } from './key-canary.js';
import { LOST_REASON_MAX } from './person-data-key.schema.js';
import type { PersonKeyUpkeep } from './person-key-upkeep.js';

export const lostKeyInput = z.object({
  keyId: z.uuid(),
  /** Why, for the next operator. Never a name. */
  reason: z.string().trim().min(1).max(LOST_REASON_MAX),
});

/**
 * Marks the named key as lost, with its audit event in the same transaction. The key is looked for
 * in each holder's scope. The canary's key is never marked: it is planted again instead.
 */
export async function markKeyLost(
  holders: KeyHolders,
  keys: Pick<PersonKeyUpkeep, 'markLost'>,
  audit: Pick<AuditWriter, 'record'>,
  input: z.infer<typeof lostKeyInput>,
): Promise<boolean> {
  for (const holder of await holders.list()) {
    if (holder === CANARY_HOLDER) continue;
    const marked = await holders.run(holder, async (tx) => {
      if (!(await keys.markLost(tx, input.keyId, input.reason))) return false;
      await audit.record(tx, {
        actorType: 'system',
        action: KEY_AUDIT_ACTIONS.keyMarkedLost,
        recordType: 'person_data_key',
        recordId: input.keyId,
        after: { reason: input.reason },
      });
      return true;
    });
    if (marked) return true;
  }
  return false;
}
