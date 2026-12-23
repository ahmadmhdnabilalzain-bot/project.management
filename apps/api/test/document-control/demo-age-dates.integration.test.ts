/**
 * The demo's `age` moves waiting submittals into the past. The date a review is due is kept twice,
 * on the step and on the revision: afterwards both name the same day, and that day is a working day.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { fixture } from './submittal-submit.fixture.js';
import { draft, send, startReview } from './submittal-review.fixture.js';

const FILE = new URL('../../../../infra/render/admin/age.sql', import.meta.url);
/** The script as it is, on the fixture's tenant and project instead of the demo's. */
const SCRIPT = readFileSync(FILE, 'utf8')
  .replace('\\g /dev/null', ';')
  .replaceAll('10000000-0000-4000-8000-000000000001', IDS.tenantA)
  .replaceAll('20000000-0000-4000-8000-000000000001', IDS.projectA1);
const RECORDS = 18;

let review: Awaited<ReturnType<typeof startReview>>;

beforeAll(async () => {
  review = await startReview();
});

afterAll(async () => {
  await review.stop();
});

const rows = async <T extends object>(query: string): Promise<T[]> =>
  (await fixture.postgres.adminPool.query<T>(query)).rows;

interface Dated {
  readonly stored: string;
  readonly step: string;
  readonly weekday: number;
  readonly sent_weekday: number;
}

const dates = () =>
  rows<Dated>(
    `select r.review_due_on::text as stored,
            (s.due_at at time zone 'Asia/Dubai')::date::text as step,
            extract(isodow from r.review_due_on)::int as weekday,
            extract(isodow from r.submitted_at at time zone 'Asia/Dubai')::int as sent_weekday
       from submittal_revisions r
       join submittal_review_steps v
         on v.submittal_revision_id = r.id and v.step_key = 'consultantReview'
       join workflow_step_all s on s.id = v.workflow_step_id
      where r.review_due_on is not null`,
  );

const guards = () =>
  rows(
    `select tgname, tgenabled::text from pg_trigger
      where tgrelid in ('submittal_revisions'::regclass, 'submittal_files'::regclass,
        'grt_workflow_decision'::regclass) order by 1`,
  );

describe('age.sql and the two due dates of a review', () => {
  it('moves_both_to_the_same_working_day', async () => {
    for (let at = 0; at < RECORDS; at += 1) {
      const { submittalId } = await draft();
      await send(submittalId);
      await review.decide('checker', submittalId, 'approved');
    }
    await fixture.postgres.adminPool.query(
      `update tenants set name = 'Cedar Plateau (demo)' where id = '${IDS.tenantA}'`,
    );
    const before = await dates();
    expect(before).toHaveLength(RECORDS);
    // The fixture's own sample tables belong to the superuser; a real database has none.
    await fixture.postgres.adminPool.query(`do $$ declare item regclass; begin
      for item in select oid::regclass from pg_class
        where relnamespace = 'public'::regnamespace and relforcerowsecurity
      loop execute format('alter table %s owner to pm_migrator', item); end loop; end $$`);
    const guarded = await guards();

    await fixture.postgres.adminPool.query(SCRIPT);

    const after = await dates();
    expect(after).toHaveLength(RECORDS);
    for (const record of after) {
      expect(record.stored).toBe(record.step);
      expect([1, 2, 3, 4, 5]).toContain(record.weekday);
      expect(record.sent_weekday).not.toBe(7);
    }
    // They did move, and some are now late.
    const today = new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);
    expect(after.filter((record) => record.stored < today).length).toBeGreaterThan(0);
    expect(after.filter((record) => record.stored >= today).length).toBeGreaterThan(0);
    expect(await guards()).toEqual(guarded);
  });
});
