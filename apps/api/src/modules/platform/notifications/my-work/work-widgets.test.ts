import { describe, expect, it } from 'vitest';
import { WORK_LIST_WIDGET_LIMIT, type WorkListWidget } from '@pm/contracts';
import { createStub } from '../../../../../test/support/create-stub.js';
import type { WidgetRequest } from '../../../dashboards/widget-provider.js';
import type { NotificationFeed } from '../feed/notification-feed.js';
import type { MyWork } from './my-work.service.js';
import { workGate, workWidgets } from './work-widgets.js';

const feed = createStub<NotificationFeed>({
  viewerFor: () =>
    Promise.resolve({ tenantId: 't', userId: 'u', organisationId: 'o', locale: 'en' }),
});

const asks = (userId: string) =>
  createStub<WidgetRequest>({
    principal: createStub<WidgetRequest['principal']>({ tenantId: 't', userId }),
    projectId: 'p',
    language: undefined,
  });

/** Lists of work that stay unanswered until the test lets them go, one after another. */
function heldWork() {
  let running = 0;
  let most = 0;
  const ends: (() => void)[] = [];
  const slow = <T>(answer: T) => {
    running += 1;
    most = Math.max(most, running);
    return new Promise<T>((resolve) => {
      ends.push(() => {
        running -= 1;
        resolve(answer);
      });
    });
  };
  return {
    work: createStub<MyWork>({
      list: () => slow({ items: [], next: null }),
      ballInCourt: () => slow([]),
    }),
    /** Lets one read end at a time, and answers the most that ran at once. */
    async drain(all: readonly Promise<unknown>[]) {
      for (const _read of all) {
        await new Promise((resolve) => setImmediate(resolve));
        ends.shift()?.();
      }
      await Promise.all(all);
      return most;
    },
  };
}

describe('the two lists of work', () => {
  it.each([
    ['one person at most three at a time', ['u'], 3],
    ['all persons together half the pool', ['u', 'v', 'w'], 5],
  ])('let %s read', async (_, persons, atOnce) => {
    const held = heldWork();
    const sources = workWidgets(held.work, feed, workGate(10));

    const all = persons.flatMap((person) =>
      [...sources, ...sources].map((source) => source.read(asks(person))),
    );

    expect(await held.drain(all)).toBe(atOnce);
  });

  const item = (n: number) => ({
    id: `item-${n}`,
    projectId: 'p',
    kind: 'step' as const,
    dueAt: null,
    overdue: false,
    since: new Date(0),
    holders: [],
    people: [],
    record: {
      id: `record-${n}`,
      type: 'submittal',
      typeLabel: 'Submittal',
      reference: `SUB-${n}`,
      projectName: 'P',
      title: 'T',
      status: 'in_review',
      dueDate: null,
      deepLink: '/x',
    },
  });

  it.each([
    [WORK_LIST_WIDGET_LIMIT, false],
    [WORK_LIST_WIDGET_LIMIT + 1, true],
  ])('with %i records say there are more: %s', async (count, hasMore) => {
    const found = Array.from({ length: count }, (_, n) => item(n));
    const work = createStub<MyWork>({
      list: () => Promise.resolve({ items: found, next: null }),
      ballInCourt: () => Promise.resolve(found),
    });

    for (const source of workWidgets(work, feed, workGate(10))) {
      const answer = (await source.read(asks('u'))) as WorkListWidget;
      expect(answer.items, source.widgetId).toHaveLength(WORK_LIST_WIDGET_LIMIT);
      expect(answer.hasMore, source.widgetId).toBe(hasMore);
    }
  });
});
