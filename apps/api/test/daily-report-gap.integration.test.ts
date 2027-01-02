// The alert for a missing daily report: the job, the events, and who reads what of it.
import { notificationListSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Party,
  PROJECT,
  type SessionWorld,
  startSessionWorld,
  TENANT,
} from './support/daily-report-session.js';
import { meetingNoticeDelivery } from './support/meeting-notices.js';
// After the support: the calendar as a first import meets a cycle through the schema.
import { recordingLogger } from './events/support.js';
import { reportGapRun } from '../src/modules/site/reports/report-gap.job.js';

/** The database of the world, as the application logs in. */
let w: SessionWorld;
let deliver: () => Promise<void>;
let run: (instant: string) => Promise<number>;

const names = (...parties: Party[]) => parties.map((party) => w.members[party].organisationId);

async function told(): Promise<string[]> {
  const { rows } = await w.fixture.adminPool.query<{ organisation: string; audience: string }>(
    `select organisation_id as organisation, audience || ' ' || report_date::text as audience
       from dsr_gaps order by 2, 1`,
  );
  return rows.map(({ organisation, audience }) => {
    const [main] = names('manager');
    return `${organisation === main ? 'main' : 'other'} ${audience}`;
  });
}

async function stageOf(stage: 'design' | 'construction') {
  const client = await w.fixture.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query('update projects set stage = $2 where id = $1', [PROJECT, stage]);
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
}

async function noticesOf(who: Party) {
  const response = await w.call(who, 'GET', '/api/v1/me/notifications?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return notificationListSchema
    .parse(response.json())
    .data.filter((one) => one.typeKey === 'site.daily_report_missing');
}

beforeAll(async () => {
  w = await startSessionWorld();
  const database = w.fixture.createAppDatabase(4);
  deliver = meetingNoticeDelivery(w.fixture, database, TENANT, PROJECT, 'dsr_gap.%');
  run = async (instant) => {
    const job = reportGapRun(database, recordingLogger(), {
      now: () => new Date(instant),
      findTenant: () => Promise.resolve(TENANT),
    });
    const counts = await job({
      signal: new AbortController().signal,
      state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
    });
    expect(counts).toMatchObject({ failed: 0 });
    return (counts as { raised: number }).raised;
  };
  // Tuesday 3 March 2026: the main contractor's report was sent.
  const opened = await w.call('manager', 'PUT', 'daily-reports/by-key/2026-03-03', {
    lateReason: 'Entered afterwards.',
  });
  expect(opened.statusCode, opened.body).toBeLessThan(300);
  const client = await w.fixture.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set status = 'submitted', submission_no = 1, submitted_at = now(),
              site_status = 'working', weather_basis = 'manual'`,
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
});

afterAll(() => w.stop());

// 20:00 on site is 16:00 UTC, the alert time of a project that set none.
describe('the alert for a missing daily report', () => {
  it('says nothing before the alert time, on a weekend, or outside construction', async () => {
    await expect(run('2026-03-04T15:59:00Z')).resolves.toBe(0);
    await expect(run('2026-03-07T17:00:00Z')).resolves.toBe(0);
    await stageOf('design');
    await expect(run('2026-03-04T16:00:00Z')).resolves.toBe(0);
    await stageOf('construction');
    await expect(told()).resolves.toEqual([]);
  });

  it('tells each company that owes the day, and the consultant after two missed days', async () => {
    // Wednesday 4: the main contractor sent yesterday, the other never has.
    await expect(run('2026-03-04T16:00:00Z')).resolves.toBe(3);

    await expect(told()).resolves.toEqual([
      'other consultant 2026-03-04',
      expect.stringMatching(/contractor 2026-03-04$/) as unknown,
      expect.stringMatching(/contractor 2026-03-04$/) as unknown,
    ]);
  });

  it('tells it once', async () => {
    await expect(run('2026-03-04T17:00:00Z')).resolves.toBe(0);
  });

  it('says nothing of a day whose report was sent', async () => {
    // Tuesday 3: the main contractor sent; the other company missed Monday too.
    await expect(run('2026-03-03T16:00:00Z')).resolves.toBe(2);

    const main = (await told()).filter((one) => one.startsWith('main'));
    expect(main).toEqual(['main contractor 2026-03-04']);
  });

  it("reaches the project manager of the company and, after two days, the consultant's", async () => {
    // A project manager limited to one place does not read a report of the whole site.
    const limited = await w.join('manager', 'project_manager', ['ZONE-ELSEWHERE']);

    await deliver();
    await deliver();
    await w.fixture.adminPool.query(`update users set locale = 'en' where id = $1`, [
      w.members.manager.userId,
    ]);

    const main = await noticesOf('manager');
    expect(main).toHaveLength(1);
    expect(main[0]).toMatchObject({
      title: 'A daily site report has not been sent',
      record: { title: 'No report was sent for 2026-03-04', status: 'missing' },
    });
    const theirs = await limited('GET', '/api/v1/me/notifications?limit=100');
    expect(notificationListSchema.parse(theirs.json()).data).toEqual([]);
    const { rows } = await w.fixture.adminPool.query<{ told: number }>(
      `select count(distinct recipient_user_id)::int as told from notification
        where type_key = 'site.daily_report_missing'`,
    );
    // The two companies' project managers and the resident engineer.
    expect(rows[0]?.told).toBe(3);
    // One per gap of the company: two missed days.
    await expect(noticesOf('sectionWriter')).resolves.not.toHaveLength(0);
    const resident = await noticesOf('resident');
    expect(resident.map((one) => one.title)).toContain('لم يُرسل التقرير اليومي للموقع');
  });

  it('shows nothing of it to a reader who has since been limited away from the report', async () => {
    await w.fixture.adminPool.query(
      `update project_member_roles set abac_conditions = '{"disciplines":"all","locations":["ZONE-ELSEWHERE"]}'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [w.members.resident.userId],
    );

    await expect(noticesOf('resident')).resolves.toEqual([]);
  });

  it.each(['engineer', 'developer', 'designLead', 'stranger'] as const)(
    'tells %s nothing',
    async (who) => {
      await expect(noticesOf(who)).resolves.toEqual([]);
    },
  );
});
