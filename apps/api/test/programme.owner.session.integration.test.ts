import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  activity,
  BASE,
  fixture,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
} from './support/programme-app.js';

/** Who owns a programme, and how changes that meet each other are ordered. */
beforeAll(startProgrammeApp);
afterAll(stopProgrammeApp);

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

describe('the owner of a programme, through a real session', () => {
  const ACTIVITY = randomUUID();
  let calendarId: string;

  beforeAll(async () => {
    const main = await signedIn('main');
    await send(main, BASE, { projectStart: '2027-01-04' });
    calendarId = (await read(main)).calendars[0]?.id ?? '';
    const added = await send(
      main,
      `${BASE}/changes`,
      { upsertActivities: [activity(ACTIVITY, 'A10', calendarId)] },
      { ifMatch: 1 },
    );
    expect(added.statusCode, added.body).toBe(200);
  });

  it('belongs to the main contractor that started it, not to a second one', async () => {
    const second = await signedIn('secondMain');
    const before = await read(await signedIn('main'));
    // It reads its own company's rows only, and none is its own.
    expect(await read(second)).toMatchObject({ isOwnCompanyView: true, activities: [] });
    const write = await send(
      second,
      `${BASE}/changes`,
      { removeActivityIds: [ACTIVITY] },
      { ifMatch: before.rowVersion },
    );
    expect(write.statusCode, write.body).toBe(404);
    expect((await send(second, BASE, { projectStart: '2027-01-04' })).statusCode).toBe(404);
    expect(await read(await signedIn('main'))).toEqual(before);
  });

  it('keeps two constraints and calculates with both, and refuses a pair that cannot be', async () => {
    const main = await signedIn('main');
    const { rowVersion } = await read(main);
    const change = (more: object) =>
      send(
        main,
        `${BASE}/changes`,
        { upsertActivities: [activity(ACTIVITY, 'A10', calendarId, more)] },
        { ifMatch: rowVersion },
      );
    const refused = await change({
      constraintType: 'startOn',
      constraintDate: '2027-01-11',
      constraint2Type: 'finishNoLaterThan',
      constraint2Date: '2027-01-29',
    });
    expect(codeOf(refused)).toBe('PROGRAMME_ACTIVITY_INVALID');
    const pair = {
      constraintType: 'startNoEarlierThan',
      constraintDate: '2027-01-11',
      constraint2Type: 'finishNoLaterThan',
      constraint2Date: '2027-01-12',
    };
    expect((await change(pair)).statusCode).toBe(200);
    const [kept] = (await read(main)).activities;
    // Starts Monday the 11th and needs three days, one more than its latest finish allows.
    expect(kept).toMatchObject({ ...pair, earlyStart: '2027-01-11', totalFloatDays: -1 });
  });

  /** Holds the programme row from outside, as a change in progress does, until `release`. */
  async function heldProgramme(): Promise<{ release: () => Promise<void> }> {
    const holder = await fixture.adminPool.connect();
    await holder.query('begin');
    await holder.query('select 1 from programme where project_id = $1 for update', [PROJECT]);
    return {
      release: async () => {
        await holder.query('commit');
        holder.release();
      },
    };
  }

  const waiting = async (requests: number) => {
    await vi.waitFor(async () => {
      const blocked = await run(
        `select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
        [],
      );
      expect(blocked.rows).toEqual([{ n: requests }]);
    });
  };

  it('lets one of two changes written against the same version through', async () => {
    const main = await signedIn('main');
    const { rowVersion } = await read(main);
    const held = await heldProgramme();
    const both = [1, 2].map((lag) =>
      send(
        main,
        `${BASE}/changes`,
        { settings: { mustFinishBy: `2027-03-0${lag}` } },
        {
          ifMatch: rowVersion,
        },
      ),
    );
    await waiting(2);
    await held.release();
    const answers = await Promise.all(both);
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409]);
    expect((await read(main)).rowVersion).toBe(rowVersion + 1);
  });

  it('waits for a change in progress before it reads', async () => {
    const main = await signedIn('main');
    const held = await heldProgramme();
    const reading = main.request('GET', BASE);
    await waiting(1);
    await held.release();
    expect((await reading).statusCode).toBe(200);
  });

  it.each(['1999-12-31', '2100-01-01'])('keeps no programme that starts on %s', async (start) => {
    await run(`delete from programme_link`, []);
    await run(`delete from programme_activity`, []);
    await run(`delete from programme where project_id = $1`, [PROJECT]);
    const refused = await send(await signedIn('main'), BASE, { projectStart: start });
    expect(codeOf(refused)).toBe('PROGRAMME_OUT_OF_RANGE');
    expect((await run(`select 1 from programme`, [])).rows).toEqual([]);
  });

  it('answers a removed main contractor as if there were nothing', async () => {
    const remove = (value: string | null) =>
      run(`update participants set deleted_at = $2 where id = $1`, [
        people.main.participantId,
        value,
      ]);
    const main = await signedIn('main');
    await remove('2027-01-01T00:00:00Z');
    try {
      expect((await main.request('GET', BASE)).statusCode).toBe(404);
      expect((await send(main, BASE, { projectStart: '2027-01-04' })).statusCode).toBe(404);
    } finally {
      await remove(null);
    }
  });
});
