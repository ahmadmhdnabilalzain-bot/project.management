// The gap calendar through real sessions: what each party is told about the days without a report.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DsrComplianceResponse, dsrComplianceResponseSchema, dsrSchema } from '@pm/contracts';
import {
  type Caller,
  type Party,
  type SessionWorld,
  startSessionWorld,
} from './support/daily-report-session.js';

/** Monday 2 to Sunday 8 March 2026: five working days and a weekend. */
const WEEK = 'daily-reports/compliance?from=2026-03-02&to=2026-03-08';

let w: SessionWorld;
/** A site engineer of the main contractor, limited to one place. */
let elsewhere: Caller;

/** The state a report reaches through the approval engine, set directly: only the day matters. */
/** A change no command makes: the triggers that guard the report are set aside for it. */
async function asStored(text: string, values: unknown[]): Promise<void> {
  const client = await w.fixture.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(text, values);
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
}

async function asReached(date: string, status: 'submitted' | 'returned'): Promise<void> {
  const opened = await w.call('manager', 'PUT', `daily-reports/by-key/${date}`, {
    lateReason: 'Entered afterwards.',
  });
  expect(opened.statusCode, opened.body).toBeLessThan(300);
  const { id } = dsrSchema.parse(opened.json());
  await asStored(
    `update daily_site_reports set status = $2, submission_no = 1, submitted_at = now(),
            site_status = 'working', weather_basis = 'manual'
      where id = $1`,
    [id, status],
  );
}

beforeAll(async () => {
  w = await startSessionWorld();
  elsewhere = await w.join('manager', 'site_engineer', ['ZONE-ELSEWHERE']);
  await asReached('2026-03-02', 'submitted');
  await asReached('2026-03-03', 'returned');
  // A draft: opened and never sent.
  const draft = await w.call('manager', 'PUT', 'daily-reports/by-key/2026-03-04', {
    lateReason: 'Entered afterwards.',
  });
  expect(draft.statusCode, draft.body).toBeLessThan(300);
});

afterAll(() => w.stop());

const calendarOf = async (who: Party): Promise<DsrComplianceResponse> => {
  const response = await w.call(who, 'GET', WEEK);
  expect(response.statusCode, response.body).toBe(200);
  return dsrComplianceResponseSchema.parse(response.json());
};

/** The session world names both contractors that compile; only the main one has a report here. */
const of = async (who: Party, company: 'manager' | 'sectionWriter') => {
  const { companies } = await calendarOf(who);
  return companies.find((one) => one.organisationId === w.members[company].organisationId);
};

describe('the gap calendar', () => {
  it.each(['manager', 'resident', 'developer', 'sectionWriter'] as const)(
    'shows %s the week of each company that reports',
    async (who) => {
      const main = await of(who, 'manager');

      expect(main?.missing).toBe(3);
      expect(main?.days.map((day) => [day.date, day.state, day.lateEntry])).toEqual([
        ['2026-03-02', 'sent', true],
        ['2026-03-03', 'returned', false],
        ['2026-03-04', 'missing', false],
        ['2026-03-05', 'missing', false],
        ['2026-03-06', 'missing', false],
      ]);
      expect((await of(who, 'sectionWriter'))?.missing).toBe(5);
    },
  );

  it('shows a site engineer the week of their own company alone', async () => {
    const { companies } = await calendarOf('engineer');

    expect(companies.map((company) => company.organisationId)).toEqual([
      w.members.manager.organisationId,
    ]);
  });

  it.each(['stranger', 'designLead'] as const)(
    'is not there for %s, as the list of reports is not',
    async (who) => {
      for (const path of [WEEK, 'daily-reports?from=2026-03-02&to=2026-03-08']) {
        const response = await w.call(who, 'GET', path);

        expect(response.statusCode, response.body).toBe(404);
      }
    },
  );

  it('is not there for a seat limited to some places, as the list is not', async () => {
    for (const path of [WEEK, 'daily-reports?from=2026-03-02&to=2026-03-08']) {
      const response = await elsewhere('GET', path);

      expect(response.statusCode, response.body).toBe(404);
    }
  });

  it.each(['from=2026-03-08&to=2026-03-02', 'from=2026-01-01&to=2026-03-04', 'from=2026-03-02'])(
    'refuses the period %s',
    async (query) => {
      const response = await w.call('manager', 'GET', `daily-reports/compliance?${query}`);

      expect(response.statusCode, response.body).toBe(400);
    },
  );
});
