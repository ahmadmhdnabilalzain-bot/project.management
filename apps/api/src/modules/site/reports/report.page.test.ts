import { describe, expect, it } from 'vitest';
import { pageOfPermitted } from './report.page.js';

const ROWS = Array.from({ length: 20 }, (_, index) => index);

const fetch = (behind: number | undefined, count: number) =>
  Promise.resolve(ROWS.slice((behind ?? -1) + 1).slice(0, count));

describe('a page of what the caller may see', () => {
  it('is full, and the next one starts behind a row that was shown', async () => {
    const page = await pageOfPermitted(fetch, (row) => row % 5 === 0, 2);

    expect(page).toEqual({ rows: [0, 5], last: 5 });
  });

  it('says that nothing follows when only hidden rows are left', async () => {
    const page = await pageOfPermitted(fetch, (row) => row < 2, 2);

    expect(page).toEqual({ rows: [0, 1], last: undefined });
  });

  it('reads past a run of hidden rows longer than a page', async () => {
    const page = await pageOfPermitted(fetch, (row) => row >= 17, 5);

    expect(page).toEqual({ rows: [17, 18, 19], last: undefined });
  });
});
