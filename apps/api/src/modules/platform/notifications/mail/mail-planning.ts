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
export async function mailWanted(
  tx: HandlerContext['tx'],
  notificationClass: NotificationClass,
  userId: string,
): Promise<boolean> {
  const { emailByDefault, emailLocked } = NOTIFICATION_CLASSES[notificationClass];
  if (emailLocked) return true;
  if (!emailByDefault) return false;
  const muted = await mutedInMail(tx, [userId], notificationClass);
  return !muted.has(userId);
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
