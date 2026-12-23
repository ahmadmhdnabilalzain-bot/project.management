import type { ModuleSwitches } from '@pm/contracts';
import type { EventLogger } from '../../../../platform/events/observability/ports.js';
import type { NotificationType, NotificationTypeRegistry } from '../domain/notification-type.js';
import type { StoredNotification } from '../persistence/feed.repository.js';
import type {
  NotificationRecordRef,
  NotificationViewer,
  RecordDescribers,
  RecordPresentation,
} from '../ports.js';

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

/** ADR-0015 D1: a `describe` port is asked about at most this many records at once. */
const DESCRIBE_BATCH = 100;

export interface PresentDependencies {
  readonly types: NotificationTypeRegistry;
  readonly describers: RecordDescribers;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly logger: EventLogger;
}

/** The viewer's answers for one record type. A type with no port, or one that fails, has none. */
async function describeRecords(
  { describers, logger }: Omit<PresentDependencies, 'types'>,
  viewer: NotificationViewer,
  recordType: string,
  refs: readonly NotificationRecordRef[],
): Promise<ReadonlyMap<string, RecordPresentation | null>> {
  const describe = describers.get(recordType);
  if (describe === undefined) {
    return new Map();
  }
  try {
    return await describe(viewer, refs);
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

/** The record a stored row is about. */
export type RecordRow = Pick<StoredNotification, 'recordType' | 'recordId' | 'projectId'>;

/**
 * `<type>:<id>` for every row the viewer may see, asking each module once. The one visibility
 * check of the feed and of My Work.
 */
export async function visibleRecords(
  deps: Omit<PresentDependencies, 'types'>,
  viewer: NotificationViewer,
  rows: readonly RecordRow[],
): Promise<ReadonlyMap<string, RecordPresentation>> {
  const found = new Map<string, RecordPresentation>();
  for (const recordType of new Set(rows.map((row) => row.recordType))) {
    const ofType = rows.filter((row) => row.recordType === recordType);
    const refs = [
      ...new Map(
        ofType.map((row) => [
          row.recordId,
          { type: recordType, id: row.recordId, projectId: row.projectId },
        ]),
      ).values(),
    ];
    if (!deps.switches.isRecordTypeEnabled(recordType)) {
      continue;
    }
    for (let from = 0; from < refs.length; from += DESCRIBE_BATCH) {
      const batch = refs.slice(from, from + DESCRIBE_BATCH);
      const answers = await describeRecords(deps, viewer, recordType, batch);
      for (const { id } of batch) {
        const answer = answers.get(id);
        if (answer) found.set(`${recordType}:${id}`, answer);
      }
    }
  }
  return found;
}

/** By name, so that a field a port adds to its answer, such as an amount, never leaves (L-062). */
export function presentationOf(answer: RecordPresentation): RecordPresentation {
  const { typeLabel, reference, projectName, title, status, dueDate, deepLink } = answer;
  const { when, place, note } = answer;
  return {
    typeLabel,
    reference,
    projectName,
    title,
    status,
    dueDate,
    deepLink,
    ...(when === undefined ? {} : { when }),
    ...(place === undefined ? {} : { place }),
    ...(note === undefined ? {} : { note }),
  };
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
        record: { ...presentationOf(record), type: row.recordType, id: row.recordId },
        reasons: row.reasons,
        createdAt: row.createdAt,
        readAt: row.readAt,
      },
    ];
  });
}
