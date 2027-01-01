import { and, eq, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import { participants } from '../../../../platform/database/schema/participants.js';
import { PARTICIPANT_STATUSES } from '../../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { users } from '../../../../platform/database/schema/users.js';
import type { NotificationLocale } from '../domain/notification-class.js';
import type { NotificationViewer } from '../ports.js';
import { inRunUpTo, standsForItsRun } from './feed-grouping.js';
import { notifications } from './notification.schema.js';

export type StoredNotification = typeof notifications.$inferSelect;

/** Whose feed is read, and for which organisation they act. */
export type FeedReader = Pick<NotificationViewer, 'userId' | 'organisationId'>;

/**
 * RULINGS §15: whether an organisation in this state on a project reads it. The type makes a new
 * state a compile error until it is decided here.
 */
const STATE_READS: Readonly<Record<(typeof PARTICIPANT_STATUSES)[number], boolean>> = {
  invited: false,
  active: true,
  suspended: true,
  removed: false,
};
const READING_STATES = PARTICIPANT_STATUSES.filter((status) => STATE_READS[status]);

/**
 * The reader's own rows that their organisation may still see: those of no project, and those of
 * a project it reads now. The same rule as the `grant_live_reader` policy of the record grants.
 * `recipientUserId` repeats what row security holds, because the feed indexes need it.
 */
function visibleTo(reader: FeedReader): SQL | undefined {
  return and(
    eq(notifications.recipientUserId, reader.userId),
    sql`(${notifications.projectId} is null or exists (
      select 1 from ${participants}
      where ${participants.tenantId} = ${notifications.tenantId}
        and ${participants.projectId} = ${notifications.projectId}
        and ${participants.organisationId} = ${reader.organisationId}
        and ${inArray(participants.status, READING_STATES)}
        and ${participants.accessMode} = 'user'
        and ${participants.deletedAt} is null))`,
  );
}

/**
 * A page of the reader's feed. The transaction must bind the reader (`app.party_org_id` and their
 * user key): row security holds every statement to it.
 */
export function feedRows(
  tx: TenantTransaction,
  reader: FeedReader,
  page: { readonly limit: number; readonly before?: number; readonly unreadOnly?: boolean },
): Promise<StoredNotification[]> {
  return (
    tx
      .select()
      .from(notifications)
      .where(
        and(
          visibleTo(reader),
          standsForItsRun(),
          page.before === undefined ? undefined : lt(notifications.seq, page.before),
          page.unreadOnly ? isNull(notifications.readAt) : undefined,
        ),
      )
      // `nulls last` is how the feed indexes are built: a bare DESC would sort every row instead.
      .orderBy(sql`${notifications.seq} desc nulls last`)
      .limit(page.limit)
  );
}

export async function findRow(
  tx: TenantTransaction,
  reader: FeedReader,
  id: string,
): Promise<StoredNotification | undefined> {
  const [row] = await tx
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), visibleTo(reader)));
  return row;
}

/**
 * Sets the read time once; a row already read keeps its first one. This is the reader's own
 * marker, not a write to the project, so a suspended organisation may set it.
 */
export async function setRead(
  tx: TenantTransaction,
  reader: FeedReader,
  which: { readonly id: string } | { readonly upToSeq: number },
): Promise<void> {
  await tx
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(
        visibleTo(reader),
        isNull(notifications.readAt),
        'id' in which ? inRunUpTo(which.id) : lte(notifications.seq, which.upToSeq),
      ),
    );
}

/** The language the reader chose. Anything the feed has no messages for reads as English. */
export async function readerLocale(
  tx: TenantTransaction,
  userId: string,
): Promise<NotificationLocale> {
  const [user] = await tx.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
  return user?.locale === 'ar' ? 'ar' : 'en';
}
