import { randomUUID } from 'node:crypto';
import { notificationMailRequestedV1 } from '@pm/contracts';
import type { HandlerContext } from '../../../../platform/events/consumers/handler.js';
import { NOTIFICATION_CLASSES, type NotificationClass } from '../domain/notification-class.js';
import { insertDelivery, mutedInMail, type NewDelivery } from './mail-delivery.repository.js';

export type PlannedMail = Omit<NewDelivery, 'id' | 'class' | 'recipientUserId'> & {
  readonly class: NotificationClass;
  readonly recipientUserId: string;
};

interface MailWish {
  readonly type: { readonly class: NotificationClass };
  readonly recipient: { readonly userId: string };
}

/**
 * Those that go by mail: each class by default, unless its person turned it off. The mutes are
 * asked once for each class.
 */
export async function wantedInMail<T extends MailWish>(
  tx: HandlerContext['tx'],
  wishes: readonly T[],
): Promise<readonly T[]> {
  const muted = new Map<NotificationClass, ReadonlySet<string>>();
  // In turn: they share the delivery's one connection.
  for (const asked of new Set(wishes.map(({ type }) => type.class))) {
    const { emailByDefault, emailLocked } = NOTIFICATION_CLASSES[asked];
    if (emailLocked || !emailByDefault) continue;
    const userIds = wishes
      .filter(({ type }) => type.class === asked)
      .map(({ recipient }) => recipient.userId);
    muted.set(asked, await mutedInMail(tx, [...new Set(userIds)], asked));
  }
  return wishes.filter(({ type, recipient }) => {
    const { emailByDefault, emailLocked } = NOTIFICATION_CLASSES[type.class];
    return emailLocked || (emailByDefault && !muted.get(type.class)?.has(recipient.userId));
  });
}

/** The same answer for one person, asked again before their mail leaves. */
export async function mailWanted(
  tx: HandlerContext['tx'],
  notificationClass: NotificationClass,
  userId: string,
): Promise<boolean> {
  const wanted = await wantedInMail(tx, [
    { type: { class: notificationClass }, recipient: { userId } },
  ]);
  return wanted.length > 0;
}

/** Writes the delivery and asks for it to be sent, in the transaction of the notification. */
export async function planMail(
  { tx, emit }: Pick<HandlerContext, 'tx' | 'emit'>,
  mail: PlannedMail,
): Promise<void> {
  const id = randomUUID();
  if (!(await insertDelivery(tx, { ...mail, id }))) return;
  await emit(notificationMailRequestedV1, {
    aggregateId: id,
    aggregateVersion: 1,
    payload: { delivery_id: id },
    actor: { type: 'system' },
    projectId: mail.projectId ?? null,
  });
}
