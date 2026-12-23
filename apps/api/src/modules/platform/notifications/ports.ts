import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import type { NotificationLocale } from './domain/notification-class.js';

/** A record as the engine and the modules name it: its type code and id, never its title. */
export interface NotificationRecordRef {
  readonly type: string;
  readonly id: string;
  /**
   * The project of the notification about it, so that a port can go straight to the record. It
   * grants nothing: the port still decides what the viewer may see.
   */
  readonly projectId?: string | null;
}

/** A person to tell, with the organisation they are told as (the row is private to it). */
export interface NotificationRecipient {
  readonly userId: string;
  readonly organisationId: string;
}

/** What one notification of an event is about: a record, and the S0 params stored with the row. */
export interface NotificationContent {
  readonly record: NotificationRecordRef;
  readonly params: Readonly<Record<string, unknown>>;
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
  /** When it happens, already in words in the reader's language, with its time zone. */
  readonly when?: string;
  /** Where it happens. */
  readonly place?: string;
  /** Why it was cancelled or ended. Only what the reader may see of the record. */
  readonly note?: string;
}

/**
 * The owning module's content port, and the only thing that decides who may see a record: the
 * planner and the feed apply no other check, so a port that answers without checking the viewer's
 * permission and scope shows the record to whoever a recipient resolver named. It is asked at the
 * moment of reading. A ref that is missing or
 * `null` in the answer is one the viewer may not see: no notification is planned, and a stored one
 * is left out of the list and of the unread count. A rejected promise never shows a record: the
 * planner retries the event, and a read leaves the entry out. The port binds the viewer's own
 * scope in its own transaction.
 */
export type DescribeRecords = (
  viewer: NotificationViewer,
  refs: readonly NotificationRecordRef[],
) => Promise<ReadonlyMap<string, RecordPresentation | null>>;

/**
 * The content port of each record type, registered by the module that owns the type. A type with
 * no port is visible to nobody: no notification is planned or shown for it.
 */
export type RecordDescribers = ReadonlyMap<string, DescribeRecords>;
