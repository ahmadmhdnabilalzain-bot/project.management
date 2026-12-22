import type { Database } from '../../../../platform/database/database.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { feedRows, findRow, readerLocale, setRead } from '../persistence/feed.repository.js';
import type { NotificationViewer } from '../ports.js';
import { type FeedItem, present, type PresentDependencies } from './present.js';

export const UNREAD_CAP = 99;
/** The unread count reads at most this many rows, in batches a `describe` port accepts. */
const COUNT_SCAN_LIMIT = 500;
const COUNT_BATCH = 100;

export interface FeedDependencies extends PresentDependencies {
  readonly database: Pick<Database, 'withScope'>;
}

export interface FeedPage {
  readonly items: readonly FeedItem[];
  /** Pass as `before` for the next page; `null` when there is none. */
  readonly nextBefore: number | null;
}

/**
 * One person's notifications, for the read API (ADR-0015 D5). Every answer is filtered by what
 * the viewer may open now. `describe` runs after the row transaction has ended, so a port can
 * open its own without holding two connections.
 */
export class NotificationFeed {
  constructor(private readonly deps: FeedDependencies) {}

  /** The signed-in person as a reader, with the language they chose. */
  async viewerFor(principal: {
    readonly tenantId: string;
    readonly userId: string;
    readonly orgId: string;
  }): Promise<NotificationViewer> {
    const reader = {
      tenantId: principal.tenantId,
      userId: principal.userId,
      organisationId: principal.orgId,
    };
    const locale = await this.asReader(reader, (tx) => readerLocale(tx, principal.userId));
    return { ...reader, locale };
  }

  /** A page can hold fewer than `limit` items, when some rows are hidden from the viewer. */
  async list(
    viewer: NotificationViewer,
    page: { readonly limit: number; readonly before?: number },
  ): Promise<FeedPage> {
    const rows = await this.asReader(viewer, (tx) =>
      feedRows(tx, viewer.userId, { ...page, limit: page.limit + 1 }),
    );
    const scanned = rows.slice(0, page.limit);
    return {
      items: await present(this.deps, viewer, scanned),
      nextBefore: rows.length > page.limit ? (scanned.at(-1)?.seq ?? null) : null,
    };
  }

  /**
   * Counts only what the list would show, so the number never reveals a hidden item. It stops at
   * `UNREAD_CAP` ("99+"), or after `COUNT_SCAN_LIMIT` rows, where the number is a lower bound.
   */
  async unreadCount(viewer: NotificationViewer): Promise<{ count: number; capped: boolean }> {
    let count = 0;
    let before: number | undefined;
    for (let scanned = 0; scanned < COUNT_SCAN_LIMIT; scanned += COUNT_BATCH) {
      const rows = await this.asReader(viewer, (tx) =>
        feedRows(tx, viewer.userId, {
          limit: COUNT_BATCH,
          unreadOnly: true,
          ...(before === undefined ? {} : { before }),
        }),
      );
      count += (await present(this.deps, viewer, rows)).length;
      if (count > UNREAD_CAP) {
        return { count: UNREAD_CAP, capped: true };
      }
      if (rows.length < COUNT_BATCH) {
        break;
      }
      before = rows.at(-1)?.seq;
    }
    return { count, capped: false };
  }

  /** False for an id that is unknown, another person's or hidden: the route answers 404. */
  async markRead(viewer: NotificationViewer, id: string): Promise<boolean> {
    const row = await this.asReader(viewer, (tx) => findRow(tx, viewer.userId, id));
    if (row === undefined || (await present(this.deps, viewer, [row])).length === 0) {
      return false;
    }
    await this.asReader(viewer, (tx) => setRead(tx, viewer.userId, { id }));
    return true;
  }

  /**
   * Marks everything up to the newest entry the client has shown, so a notification that arrives
   * during the click stays unread. It reports nothing: a number would count hidden rows too.
   */
  async markAllRead(viewer: NotificationViewer, upToSeq: number): Promise<void> {
    await this.asReader(viewer, (tx) => setRead(tx, viewer.userId, { upToSeq }));
  }

  private asReader<T>(
    viewer: Omit<NotificationViewer, 'locale'>,
    fn: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.deps.database.withScope(
      {
        tenantId: viewer.tenantId,
        partyOrgId: viewer.organisationId,
        principalKeys: [`user:${viewer.userId}`],
      },
      fn,
    );
  }
}
