import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
  type NotificationResponse,
  type RouteContract,
} from '@pm/contracts';
import type { CallOptions } from '../api/client';
import { TEST_PROJECT } from './fake-ids';

const SUBMITTAL_ID = '0190c7a1-0000-7000-8000-0000000000a1';

/** Synthetic records only. `seq` rises with time, as on the server. */
export function testUpdate(
  seq: number,
  changes: Partial<Omit<NotificationResponse, 'record'>> & {
    readonly record?: Partial<NotificationResponse['record']>;
  } = {},
): NotificationResponse {
  const { record, ...rest } = changes;
  return {
    id: `0190c7a1-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    seq,
    typeKey: 'workflow.step_assigned',
    class: 'assignment',
    urgency: 'normal',
    title: 'A step is waiting for you',
    reasons: ['assignee'],
    createdAt: '2026-12-22T08:00:00.000Z',
    readAt: null,
    ...rest,
    record: {
      type: 'submittal',
      id: SUBMITTAL_ID,
      typeLabel: 'Submittal',
      reference: `MT1-MAS-${String(seq).padStart(4, '0')}`,
      projectName: TEST_PROJECT.name,
      title: 'Lobby floor stone',
      status: 'in_review',
      dueDate: null,
      deepLink: `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${SUBMITTAL_ID}`,
      ...record,
    },
  };
}

export interface FakeUpdates {
  /** Newest first. Mutable, so that a test can let one arrive. */
  items: NotificationResponse[];
  /** Overrides the number of unread entries, as when the count is capped. */
  count?: { readonly count: number; readonly capped: boolean };
  /** The next calls of these operations fail with this. */
  failures: Partial<Record<string, Error>>;
  /** The list never answers. */
  isListSilent?: boolean;
  /** The count never answers. */
  isCountSilent?: boolean;
  /** Entries the list gives at a time. */
  pageSize?: number;
  /** Newer rows the server leaves out because the reader may no longer open their record. */
  hiddenFirst?: number;
}

export function fakeUpdates(items: NotificationResponse[] = []): FakeUpdates {
  return { items, failures: {} };
}

const unread = (updates: FakeUpdates) => updates.items.filter((item) => item.readAt === null);
const READ_AT = '2026-12-22T09:00:00.000Z';

/** Answers the feed routes, or `undefined` for a route that is not one of them. */
export function answerUpdates(
  updates: FakeUpdates,
  route: RouteContract,
  options: CallOptions,
): Promise<unknown> | undefined {
  const routes = [listNotificationsRoute, unreadCountRoute, markReadRoute, markAllReadRoute];
  const { operationId } = route;
  if (!routes.some((own) => own.operationId === operationId)) return undefined;
  const failure = updates.failures[operationId];
  if (failure) return Promise.reject(failure);
  if (operationId === unreadCountRoute.operationId) {
    if (updates.isCountSilent) return new Promise(() => undefined);
    return Promise.resolve({
      status: 200,
      data: updates.count ?? { count: unread(updates).length, capped: false },
    });
  }
  if (operationId === listNotificationsRoute.operationId) {
    if (updates.isListSilent) return new Promise(() => undefined);
    const size = updates.pageSize ?? 50;
    const from = Number(options.query?.['cursor'] ?? '0');
    const next = from + size;
    const rows = [...Array<null>(updates.hiddenFirst ?? 0).fill(null), ...updates.items];
    return Promise.resolve({
      status: 200,
      data: {
        data: rows.slice(from, next).filter((row) => row !== null),
        page: { limit: size, nextCursor: next < rows.length ? String(next) : null },
      },
    });
  }
  const upTo = (options.body as { upToSeq?: number } | undefined)?.upToSeq;
  updates.items = updates.items.map((item) =>
    item.id === options.params?.['notificationId'] || (upTo !== undefined && item.seq <= upTo)
      ? { ...item, readAt: item.readAt ?? READ_AT }
      : item,
  );
  return Promise.resolve({ status: 204, data: undefined });
}
