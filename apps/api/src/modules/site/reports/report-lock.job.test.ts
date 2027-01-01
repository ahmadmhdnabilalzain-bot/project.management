import { describe, expect, it } from 'vitest';
import { reportLockRun } from './report-lock.job.js';
import type { DueReport } from './report.engine.repository.js';

const due = (reportId: string): DueReport => ({
  tenantId: 't',
  projectId: 'p',
  reportId,
  ownerOrgId: 'o',
});

/** The due list as the database keeps it: a locked report leaves it, a failed one stays. */
function world(broken: number, sound: number) {
  let list = [
    ...Array.from({ length: broken }, (_, index) => due(`broken-${String(index)}`)),
    ...Array.from({ length: sound }, (_, index) => due(`sound-${String(index)}`)),
  ];
  const failed: string[] = [];
  const run = reportLockRun(
    (limit, skip) => Promise.resolve(list.slice(skip, skip + limit)),
    (report) => {
      if (report.reportId.startsWith('broken')) return Promise.reject(new Error('no'));
      list = list.filter((one) => one !== report);
      return Promise.resolve(true);
    },
    (report) => failed.push(report.reportId),
    5,
  );
  return { run: () => run({ signal: new AbortController().signal } as never), failed };
}

describe('one run of the lock', () => {
  it('locks the others when a whole batch before them fails', async () => {
    const { run, failed } = world(7, 3);

    expect(await run()).toMatchObject({ locked: 3, failed: 7, more: 0 });
    expect(new Set(failed).size).toBe(7);
  });

  it('locks no more than a batch, and says that more wait', async () => {
    const { run } = world(0, 12);

    expect(await run()).toMatchObject({ examined: 5, locked: 5, more: 1 });
  });

  it('ends when everything fails', async () => {
    const { run } = world(200, 0);

    expect(await run()).toMatchObject({ examined: 50, locked: 0, failed: 50 });
  });
});
