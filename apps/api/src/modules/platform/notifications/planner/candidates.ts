import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../../platform/events/consumers/handler.js';
import { NOTIFICATION_CLASSES } from '../domain/notification-class.js';
import { type NotificationType, parseNotificationParams } from '../domain/notification-type.js';
import type { NotificationContent, NotificationRecipient } from '../ports.js';

/** One person one type wants to tell about one record. */
export interface Candidate {
  readonly type: NotificationType;
  readonly recipient: NotificationRecipient;
  readonly content: NotificationContent;
  readonly reasons: readonly string[];
}

/** Classes from the strongest to the weakest, in the order they are declared. */
const STRENGTH: readonly string[] = Object.keys(NOTIFICATION_CLASSES);

export async function candidatesOf(
  types: readonly NotificationType[],
  tx: TenantTransaction,
  event: ConsumedEvent,
): Promise<readonly Candidate[]> {
  const candidates: Candidate[] = [];
  // In turn, not in parallel: every resolver reads through the delivery's one connection.
  for (const type of types) {
    const recipients = await type.recipients({ tx, event });
    if (recipients.length === 0) {
      continue;
    }
    const content = type.content(event);
    const params = parseNotificationParams(type, content.params);
    candidates.push(
      ...recipients.map((recipient) => ({
        type,
        recipient,
        content: { record: content.record, params },
        reasons: [type.reason],
      })),
    );
  }
  return candidates;
}

/** One candidate per person: the strongest class wins and the reasons are merged (ADR-0015 D7). */
export function mergeByRecipient(candidates: readonly Candidate[]): readonly Candidate[] {
  const byUser = new Map<string, Candidate>();
  [...candidates]
    .sort((a, b) => STRENGTH.indexOf(a.type.class) - STRENGTH.indexOf(b.type.class))
    .forEach((candidate) => {
      const userId = candidate.recipient.userId;
      const first = byUser.get(userId) ?? candidate;
      const reasons = [...new Set([...first.reasons, ...candidate.reasons])].sort();
      byUser.set(userId, { ...first, reasons });
    });
  return [...byUser.values()];
}
