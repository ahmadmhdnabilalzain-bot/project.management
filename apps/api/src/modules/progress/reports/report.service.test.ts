import { describe, expect, it, vi } from 'vitest';
import { ProgressReportService } from './report.service.js';

describe('the decisions a freeze counts', () => {
  // The wait for a connection may cross midnight; the tree and the curve must still agree.
  it('are those up to the day of the state it reads, not of the request', async () => {
    let now = new Date('2026-03-31T19:59:59Z');
    const load = vi.fn(() => Promise.resolve({ view: null, weightSetVersion: null }));
    const service = new ProgressReportService({
      clock: { now: () => now },
      database: {
        withScopeSnapshot: (_scope: unknown, read: (tx: unknown) => Promise<unknown>) => {
          now = new Date('2026-03-31T20:00:01Z');
          return read({ execute: () => Promise.resolve() });
        },
      },
      progress: { load },
    } as unknown as ConstructorParameters<typeof ProgressReportService>[0]);

    await expect(
      service.gather('t', 'p', {
        profileKeys: ['generic.developer_monthly'],
        periodStart: '2026-03-01',
        dataDate: '2026-03-31',
      }),
    ).rejects.toThrow('active weight set');
    expect(load).toHaveBeenCalledWith(expect.anything(), 'p', '2026-03-31', true, '2026-04-01');
  });
});
