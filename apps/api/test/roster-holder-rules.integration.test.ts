import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { participants, projectPeople } from '../src/platform/database/schema/index.js';
import {
  type Appointment,
  refusal,
  type RosterFixture,
  startRosterFixture,
} from './support/roster-fixture.js';

// Each condition of the two holder triggers, and the grants, with a case that fails without it.

let fixture: RosterFixture;
let MC: string;

const MAIN: Appointment = { partyType: 'main_contractor' };
const SUB: Appointment = { partyType: 'domestic_subcontractor', accessMode: 'record_only' };
const gone = (appointment: Appointment) =>
  [
    ['removed', { ...appointment, status: 'removed' }],
    ['deleted', { ...appointment, deleted: true }],
  ] as const;

beforeAll(async () => {
  fixture = await startRosterFixture();
  MC = await fixture.company(MAIN);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('a main contractor holds only what its live appointments allow', () => {
  it('refuses to put people on a project where it is not the main contractor', async () => {
    const sub = await fixture.company(SUB, { ...SUB, project: 'other' });
    const elsewhere = await fixture.company(
      { ...MAIN, project: 'other' },
      { partyType: 'enabling_contractor' },
    );
    const worker = await fixture.addWorker(elsewhere, sub);

    expect(await refusal(fixture.assign(elsewhere, sub, worker))).toBe(
      'project_person_holder_rule',
    );
  });

  it('refuses a worker when its project is not one the employer is on', async () => {
    const sub = await fixture.company(SUB);
    const elsewhere = await fixture.company({ ...MAIN, project: 'other' });

    expect(await refusal(fixture.addWorker(elsewhere, sub))).toBe('worker_holder_rule');
  });

  it.each(gone(MAIN))('refuses a worker once its appointment is %s', async (_how, appointment) => {
    const sub = await fixture.company(SUB);
    const former = await fixture.company(appointment);

    expect(await refusal(fixture.addWorker(former, sub))).toBe('worker_holder_rule');
  });

  it.each(gone(MAIN))(
    'refuses an assignment where its appointment is %s',
    async (_how, appointment) => {
      const sub = await fixture.company(SUB, { ...SUB, project: 'other' });
      const former = await fixture.company(appointment, { ...MAIN, project: 'other' });
      const worker = await fixture.addWorker(former, sub);

      expect(await refusal(fixture.assign(former, sub, worker))).toBe('project_person_holder_rule');
    },
  );

  it.each(gone(SUB))(
    'refuses a worker whose employer’s appointment on its project is %s',
    async (_how, appointment) => {
      const sub = await fixture.company(appointment, { ...SUB, project: 'other' });

      expect(await refusal(fixture.addWorker(MC, sub))).toBe('worker_holder_rule');
    },
  );

  it.each(gone({ partyType: 'testing_lab' }))(
    'ignores an employer’s %s appointment with a login',
    async (_how, former) => {
      const lab = await fixture.company(SUB, former);

      const worker = await fixture.addWorker(MC, lab);

      await expect(fixture.assign(MC, lab, worker)).resolves.toBeDefined();
    },
  );

  it('lets nobody put a company on a project where it is record-only but has a login elsewhere', async () => {
    const lab = await fixture.company(
      { partyType: 'testing_lab', accessMode: 'record_only' },
      { partyType: 'testing_lab', project: 'other' },
    );
    const own = await fixture.addWorker(lab, lab);

    expect(await refusal(fixture.assign(lab, lab, own))).toBe('project_person_holder_rule');
    expect(await refusal(fixture.addWorker(MC, lab))).toBe('worker_holder_rule');
  });
});

describe('after the employer has left the project', () => {
  async function assignedThenRemoved() {
    const employer = await fixture.company({ partyType: 'enabling_contractor' });
    const worker = await fixture.addWorker(employer, employer);
    await fixture.assign(employer, employer, worker);
    await fixture.admin
      .update(participants)
      .set({ status: 'removed' })
      .where(eq(participants.organisationId, employer));
    const change = (values: Partial<typeof projectPeople.$inferInsert>) =>
      fixture.asParty(employer, (transaction) =>
        transaction.update(projectPeople).set(values).where(eq(projectPeople.workerId, worker)),
      );
    return change;
  }

  it('can end an assignment', async () => {
    const change = await assignedThenRemoved();

    await expect(change({ status: 'ended', toDate: '2026-02-01' })).resolves.toBeDefined();
  });

  it('cannot change one in any other way', async () => {
    const change = await assignedThenRemoved();

    expect(await refusal(change({ status: 'active' }))).toBe('project_person_holder_rule');
  });
});

describe('a change of the employer while a holder is being written', () => {
  /** Runs `write` while an uncommitted change gives the employer a login, then commits it. */
  async function duringLoginGrant(employer: string, write: () => Promise<unknown>) {
    const changer = await fixture.postgres.adminPool.connect();
    try {
      await changer.query('begin');
      await changer.query(
        "update participants set access_mode = 'user' where organisation_id = $1",
        [employer],
      );
      const progress = { settled: false };
      const outcome = refusal(write()).finally(() => (progress.settled = true));
      // Until the write waits on the changed row, or finishes without waiting.
      for (;;) {
        const { rows } = await fixture.postgres.adminPool.query(
          "select 1 from pg_stat_activity where wait_event_type = 'Lock'",
        );
        if (progress.settled || rows.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await changer.query('commit');
      return await outcome;
    } finally {
      changer.release();
    }
  }

  const LAB: Appointment = { partyType: 'testing_lab', accessMode: 'record_only' };

  it('makes a new worker wait, and refuses the old holder', async () => {
    const lab = await fixture.company(LAB);

    expect(await duringLoginGrant(lab, () => fixture.addWorker(MC, lab))).toBe(
      'worker_holder_rule',
    );
  });

  it('makes a new assignment wait, and refuses the old holder', async () => {
    const lab = await fixture.company(LAB);
    const worker = await fixture.addWorker(MC, lab);

    expect(await duringLoginGrant(lab, () => fixture.assign(MC, lab, worker))).toBe(
      'project_person_holder_rule',
    );
  });
});

describe('what the application may change', () => {
  it.each([
    ['worker', ['full_name', 'row_version', 'status', 'updated_at', 'updated_by']],
    [
      'project_person',
      ['from_date', 'row_version', 'status', 'to_date', 'trade_id', 'updated_at', 'updated_by'],
    ],
  ])('updates only these columns of %s', async (table, expected) => {
    const { rows } = await fixture.postgres.adminPool.query<{ column: string }>(
      `select attname as "column" from pg_attribute
       where attrelid = $1::regclass and attnum > 0 and not attisdropped
         and has_column_privilege('pm_app', attrelid, attnum, 'UPDATE')
       order by 1`,
      [table],
    );

    expect(rows.map((row) => row.column)).toEqual(expected);
  });
});
