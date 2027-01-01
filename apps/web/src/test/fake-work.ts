import {
  countWorkItemsRoute,
  listWorkItemsRoute,
  type RouteContract,
  type WorkItemResponse,
} from '@pm/contracts';
import type { CallOptions } from '../api/client';
import { TEST_PROJECT } from './fake-ids';

/** Synthetic records only. */
export function testWorkItem(
  number: number,
  changes: Partial<Omit<WorkItemResponse, 'record'>> & {
    readonly record?: Partial<WorkItemResponse['record']>;
  } = {},
): WorkItemResponse {
  const { record, ...rest } = changes;
  const id = `0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`;
  return {
    id,
    projectId: TEST_PROJECT.projectId,
    kind: 'consultantReview',
    dueAt: null,
    overdue: false,
    since: '2026-12-20T06:00:00.000Z',
    ...rest,
    record: {
      type: 'submittal',
      id,
      typeLabel: 'Submittal',
      reference: `MT1-MAS-${String(number).padStart(4, '0')}`,
      projectName: TEST_PROJECT.name,
      title: `Stone sample ${String(number)}`,
      status: 'in_review',
      dueDate: null,
      deepLink: `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${id}`,
      ...record,
    },
  };
}

export interface FakeWork {
  /** In the server's order: overdue first, then by due date, none last. */
  items: WorkItemResponse[];
  failures: Partial<Record<string, Error>>;
  isListSilent?: boolean;
  isCountSilent?: boolean;
  pageSize?: number;
  /** Items ahead of these that the server leaves out: the reader may no longer open them. */
  hiddenFirst?: number;
}

export function fakeWork(items: WorkItemResponse[] = []): FakeWork {
  return { items, failures: {} };
}

/** Answers the My Work routes, or `undefined` for a route that is not one of them. */
export function answerWork(
  work: FakeWork,
  route: RouteContract,
  options: CallOptions,
): Promise<unknown> | undefined {
  const { operationId } = route;
  const isList = operationId === listWorkItemsRoute.operationId;
  if (!isList && operationId !== countWorkItemsRoute.operationId) return undefined;
  const failure = work.failures[operationId];
  if (failure) return Promise.reject(failure);
  if (!isList) {
    if (work.isCountSilent) return new Promise(() => undefined);
    const badge = (count: number) => ({ count: Math.min(count, 99), capped: count > 99 });
    return Promise.resolve({
      status: 200,
      data: {
        open: badge(work.items.length),
        overdue: badge(work.items.filter((item) => item.overdue).length),
      },
    });
  }
  if (work.isListSilent) return new Promise(() => undefined);
  const size = work.pageSize ?? 50;
  const from = Number(options.query?.['cursor'] ?? '0');
  const next = from + size;
  const rows = [...Array<null>(work.hiddenFirst ?? 0).fill(null), ...work.items];
  return Promise.resolve({
    status: 200,
    data: {
      data: rows.slice(from, next).filter((row) => row !== null),
      page: { limit: size, nextCursor: next < rows.length ? String(next) : null },
    },
  });
}
