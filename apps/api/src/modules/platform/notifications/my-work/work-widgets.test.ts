import { describe, expect, it } from 'vitest';
import { createStub } from '../../../../../test/support/create-stub.js';
import type { WidgetRequest } from '../../../dashboards/widget-provider.js';
import type { NotificationFeed } from '../feed/notification-feed.js';
import type { MyWork } from './my-work.service.js';
import { workWidgets } from './work-widgets.js';

describe('the two lists of work', () => {
  it('read at most three at a time between them', async () => {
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
    const work = createStub<MyWork>({
      list: () => slow({ items: [], next: null }),
      ballInCourt: () => slow([]),
    });
    const feed = createStub<NotificationFeed>({
      viewerFor: () =>
        Promise.resolve({ tenantId: 't', userId: 'u', organisationId: 'o', locale: 'en' }),
    });
    const sources = workWidgets(work, feed);
    const request = createStub<WidgetRequest>({
      principal: createStub<WidgetRequest['principal']>({}),
      projectId: 'p',
      language: undefined,
    });

    const all = [...sources, ...sources, ...sources].map((source) => source.read(request));
    // Let one read end at a time, until all six are done.
    for (const _read of all) {
      await new Promise((resolve) => setImmediate(resolve));
      ends.shift()?.();
    }
    await Promise.all(all);

    expect(most).toBe(3);
  });
});
