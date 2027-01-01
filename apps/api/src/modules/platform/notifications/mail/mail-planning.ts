import { randomUUID } from 'node:crypto';
import { notificationMailRequestedV1 } from '@pm/contracts';
import type { HandlerContext } from '../../../../platform/events/consumers/handler.js';
import { NOTIFICATION_CLASSES, type NotificationClass } from '../domain/notification-class.js';
import { insertDelivery, mutedInMail, type NewDelivery } from './mail-delivery.repository.js';

export type PlannedMail = Omit<NewDelivery, 'id' | 'class' | 'recipientUserId'> & {
  readonly class: NotificationClass;
  readonly recipientUserId: string;
};

/** Whether this class goes by mail to this person: by default, and unless they turned it off. */
async function wanted(tx: HandlerContext['tx'], mail: PlannedMail): Promise<boolean> {
  const { emailByDefault, emailLocked } = NOTIFICATION_CLASSES[mail.class];
  if (emailLocked) return true;
  if (!emailByDefault) return false;
  const muted = await mutedInMail(tx, [mail.recipientUserId], mail.class);
  return !muted.has(mail.recipientUserId);
}

/** Writes the delivery and asks for it to be sent, in the transaction of the notification. */
export async function planMail(
  { tx, emit }: Pick<HandlerContext, 'tx' | 'emit'>,
  mail: PlannedMail,
): Promise<void> {
  if (!(await wanted(tx, mail))) return;
  const id = randomUUID();
  await insertDelivery(tx, { ...mail, id });
  await emit(notificationMailRequestedV1, {
    aggregateId: id,
    aggregateVersion: 1,
    payload: { delivery_id: id },
    actor: { type: 'system' },
    projectId: mail.projectId ?? null,
  });
}
