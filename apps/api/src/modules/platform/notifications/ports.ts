import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import type { NotificationLocale } from './domain/notification-class.js';

/** A record as the engine and the modules name it: its type code and id, never its title. */
export interface NotificationRecordRef {
  readonly type: string;
  readonly id: string;
}

/** A person to tell, with the organisation they are told as (the row is private to it). */
export interface NotificationRecipient {
  readonly userId: string;
  readonly organisationId: string;
}

/** Who an event concerns. It returns record-holding members only, never a record-only party. */
export type RecipientResolver = (input: {
  readonly tx: TenantTransaction;
  readonly event: ConsumedEvent;
}) => Promise<readonly NotificationRecipient[]>;

/** The person looking at a notification now. */
export interface NotificationViewer extends NotificationRecipient {
  readonly tenantId: string;
  readonly locale: NotificationLocale;
}

/** What a reader may see of a record now (ADR-0015 D1): S0 values only, never an amount. */
export interface RecordPresentation {
  readonly typeLabel: string;
  readonly reference: string;
  readonly projectName: string;
  readonly title: string;
  readonly status: string;
  readonly dueDate: string | null;
  readonly deepLink: string;
}

/**
 * The owning module's content port, asked at the moment of reading. A ref that is missing or
 * `null` in the answer is one the viewer may not see: the notification is left out of the list
 * and of the unread count. A rejected promise is treated the same way (fail closed).
 */
export type DescribeRecords = (
  viewer: NotificationViewer,
  refs: readonly NotificationRecordRef[],
) => Promise<ReadonlyMap<string, RecordPresentation | null>>;
