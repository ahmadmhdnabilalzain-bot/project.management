import type { EventLogger } from '../../../../platform/events/observability/ports.js';
import type { NotificationType, NotificationTypeRegistry } from '../domain/notification-type.js';
import type { StoredNotification } from '../persistence/feed.repository.js';
import type { NotificationViewer, RecordDescribers, RecordPresentation } from '../ports.js';

/** One entry of the feed, with the record as it is now. */
export interface FeedItem {
  readonly id: string;
  readonly seq: number;
  readonly typeKey: string;
  readonly class: string;
  readonly urgency: string;
  readonly title: string;
  readonly record: RecordPresentation & { readonly type: string; readonly id: string };
  readonly reasons: readonly string[];
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

export interface PresentDependencies {
  readonly types: NotificationTypeRegistry;
  readonly describers: RecordDescribers;
  readonly logger: EventLogger;
}

/** The viewer's answers for one record type. A type with no port, or one that fails, has none. */
async function describeRecords(
  { describers, logger }: PresentDependencies,
  viewer: NotificationViewer,
  recordType: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, RecordPresentation | null>> {
  const describe = describers.get(recordType);
  if (describe === undefined) {
    return new Map();
  }
  try {
    return await describe(
      viewer,
      ids.map((id) => ({ type: recordType, id })),
    );
  } catch (error) {
    // Fail closed. The error's message could quote the record, so only its name is logged.
    logger.warn(
      {
        recordType,
        tenantId: viewer.tenantId,
        userId: viewer.userId,
        errorName: error instanceof Error ? error.name : typeof error,
      },
      'notification describe failed; its entries are left out',
    );
    return new Map();
  }
}

/** `<type>:<id>` for every row the viewer may see, asking each module once. */
async function visibleRecords(
  deps: PresentDependencies,
  viewer: NotificationViewer,
  rows: readonly StoredNotification[],
): Promise<ReadonlyMap<string, RecordPresentation>> {
  const found = new Map<string, RecordPresentation>();
  for (const recordType of new Set(rows.map((row) => row.recordType))) {
    const ofType = rows.filter((row) => row.recordType === recordType);
    const ids = [...new Set(ofType.map((row) => row.recordId))];
    const answers = await describeRecords(deps, viewer, recordType, ids);
    for (const id of ids) {
      const answer = answers.get(id);
      if (answer) found.set(`${recordType}:${id}`, answer);
    }
  }
  return found;
}

function titleOf(type: NotificationType, locale: 'en' | 'ar', params: unknown): string {
  const values = params as Readonly<Record<string, unknown>>;
  return type.messages[locale].title.replace(/\{(\w+)\}/g, (_, name: string) =>
    String(values[name]),
  );
}

/** The rows the viewer may see now, in the order given. */
export async function present(
  deps: PresentDependencies,
  viewer: NotificationViewer,
  rows: readonly StoredNotification[],
): Promise<readonly FeedItem[]> {
  const records = await visibleRecords(deps, viewer, rows);
  return rows.flatMap((row) => {
    const type = deps.types.find(row.typeKey);
    const record = records.get(`${row.recordType}:${row.recordId}`);
    if (type === undefined || record === undefined) {
      return [];
    }
    return [
      {
        id: row.id,
        seq: row.seq,
        typeKey: row.typeKey,
        class: row.class,
        urgency: row.urgency,
        title: titleOf(type, viewer.locale, row.params),
        record: { ...record, type: row.recordType, id: row.recordId },
        reasons: row.reasons,
        createdAt: row.createdAt,
        readAt: row.readAt,
      },
    ];
  });
}
