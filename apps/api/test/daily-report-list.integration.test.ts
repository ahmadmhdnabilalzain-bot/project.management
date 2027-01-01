// The list of reports comes in pages, each report once, whatever the period holds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

const EARLIER = 7;
let w: ReportWorld;
let all: string[];
let range: string;

interface Page {
  items: { id: string }[];
  nextCursor: string | null;
}

beforeAll(async () => {
  w = await startReportWorld();
  const report = await w.sent();
  const client = await w.f.db.postgres.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    // Seven earlier drafts of the same company: only the day and the reference differ.
    await client.query(
      `insert into daily_site_reports
         (tenant_id, project_id, owner_org_id, report_date, ref, site_status, status, lang,
          submission_no, submitted_at, created_by, updated_by)
       select tenant_id, project_id, owner_org_id, report_date - n, ref || '-' || n, null,
              'draft', lang, 0, null, created_by, updated_by
         from daily_site_reports, generate_series(1, $2) n
        where id = $1`,
      [report.id, EARLIER],
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
  const rows = await w.f.db.postgres.adminPool.query<{ id: string; date: string }>(
    `select id, report_date::text as date from daily_site_reports
      where tenant_id = $1 and project_id = $2 order by report_date desc, ref, id`,
    [TENANT_A, PROJECT_A1],
  );
  all = rows.rows.map((row) => row.id);
  range = `from=${rows.rows.at(-1)?.date ?? ''}&to=${report.reportDate}`;
  w.as(w.manager);
});

afterAll(() => w.stop());

const list = async (query: string) => {
  const response = await w.call('GET', `/daily-reports?${query}`);
  return { response, page: response.json<Page>() };
};

describe('the list of reports', () => {
  it('holds everything in one answer when it fits, with no next page', async () => {
    const { page, response } = await list(range);

    expect(page.items.map((one) => one.id)).toEqual(all);
    expect(page.nextCursor).toBeNull();
    expect(response.headers.link).toBeUndefined();
  });

  it('gives each report once over its pages, newest day first', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const answer: { page: Page; response: { headers: { link?: unknown } } } = await list(
        `${range}&limit=3${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      seen.push(...answer.page.items.map((one) => one.id));
      cursor = answer.page.nextCursor;
      expect(answer.response.headers.link === undefined).toBe(cursor === null);
      pages += 1;
    } while (cursor !== null && pages < 10);

    expect(seen).toEqual(all);
    expect(pages).toBe(3);
  });

  it('refuses a cursor of another period', async () => {
    const { page } = await list(`${range}&limit=3`);
    const other = await list(`${range.replace(/from=\d{4}/, 'from=2000')}&cursor=x`);
    const moved = await list(`from=2000-01-01&to=2000-01-02&cursor=${page.nextCursor ?? ''}`);

    expect([other.response.statusCode, moved.response.statusCode]).toEqual([400, 400]);
  });
});
