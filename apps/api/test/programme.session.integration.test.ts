import { randomUUID } from 'node:crypto';
import type { ProgrammeReceipt } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activity,
  BASE,
  FOREIGN_NODE,
  NODE,
  people,
  PROJECT,
  read,
  run,
  send,
  signedIn,
  startProgrammeApp,
  stopProgrammeApp,
  TENANT,
} from './support/programme-app.js';

/** The programme as signed-in browsers of each party reach it. */
beforeAll(startProgrammeApp);
afterAll(stopProgrammeApp);

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

describe('the programme through a real session', () => {
  const FIRST = randomUUID();
  const SECOND = randomUUID();
  let calendarId: string;

  it('is not there until the main contractor starts it', async () => {
    const main = await signedIn('main');
    expect((await main.request('GET', BASE)).statusCode).toBe(404);
    const key = randomUUID();
    const body = { projectStart: '2027-01-04' };
    const created = await send(main, BASE, body, { key });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json()).toEqual({ projectId: PROJECT, rowVersion: 1, projectFinish: null });
    const replayed = await send(main, BASE, body, { key });
    expect([replayed.statusCode, replayed.headers['idempotent-replayed']]).toEqual([201, 'true']);
    expect(codeOf(await send(main, BASE, body))).toBe('PROGRAMME_EXISTS');
    const [calendar] = (await read(main)).calendars;
    expect(calendar?.name).toBe('Site week');
    calendarId = calendar?.id ?? '';
  });

  it('calculates and keeps what the main contractor writes', async () => {
    const main = await signedIn('main');
    const changed = await send(
      main,
      `${BASE}/changes`,
      {
        upsertActivities: [activity(FIRST, 'A10', calendarId), activity(SECOND, 'A20', calendarId)],
        upsertLinks: [{ predecessorId: FIRST, successorId: SECOND, type: 'FS', lagDays: 1 }],
      },
      { ifMatch: 1 },
    );
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<ProgrammeReceipt>().rowVersion).toBe(2);
    const programme = await read(main);
    expect(programme.activities.map((a) => [a.code, a.earlyStart, a.earlyFinish])).toEqual([
      ['A10', '2027-01-04', '2027-01-06'],
      // One lag day on Thursday the 7th, then Friday the 8th, Monday and Tuesday.
      ['A20', '2027-01-08', '2027-01-12'],
    ]);
    expect(programme.projectFinish).toBe('2027-01-12');
    expect(programme.links).toHaveLength(1);
  });

  it('swaps two codes and removes an activity with its links in one change', async () => {
    const main = await signedIn('main');
    const swapped = await send(
      main,
      `${BASE}/changes`,
      {
        upsertActivities: [activity(FIRST, 'A20', calendarId), activity(SECOND, 'A10', calendarId)],
      },
      { ifMatch: 2 },
    );
    expect(swapped.statusCode, swapped.body).toBe(200);
    const removed = await send(
      main,
      `${BASE}/changes`,
      { removeActivityIds: [FIRST] },
      { ifMatch: 3 },
    );
    expect(removed.statusCode, removed.body).toBe(200);
    const programme = await read(main);
    expect(programme.activities.map((a) => a.code)).toEqual(['A10']);
    expect(programme.links).toEqual([]);
  });

  it('refuses a stale version, a circle and a node of another project, and changes nothing', async () => {
    const main = await signedIn('main');
    const before = await read(main);
    const changes = `${BASE}/changes`;
    const stale = await send(main, changes, { removeActivityIds: [SECOND] }, { ifMatch: 1 });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);
    const extra = randomUUID();
    const circle = await send(
      main,
      changes,
      {
        upsertActivities: [activity(extra, 'A30', calendarId)],
        upsertLinks: [
          { predecessorId: extra, successorId: SECOND, type: 'FS', lagDays: 0 },
          { predecessorId: SECOND, successorId: extra, type: 'FS', lagDays: 0 },
        ],
      },
      { ifMatch: before.rowVersion },
    );
    expect([circle.statusCode, codeOf(circle)]).toEqual([422, 'PROGRAMME_CYCLE']);
    const foreign = await send(
      main,
      changes,
      { upsertActivities: [activity(extra, 'A30', calendarId, { wbsNodeId: FOREIGN_NODE })] },
      { ifMatch: before.rowVersion },
    );
    expect(codeOf(foreign)).toBe('REFERENCE_INVALID');
    const stranger = await send(
      main,
      changes,
      {
        upsertActivities: [
          activity(extra, 'A30', calendarId, { responsibleOrgId: people.outsider.organisationId }),
        ],
      },
      { ifMatch: before.rowVersion },
    );
    expect(codeOf(stranger)).toBe('REFERENCE_INVALID');
    expect(await read(main)).toEqual(before);
    const audited = await run(
      `select count(*)::int as n from audit_event where record_type = 'programme'`,
      [],
    );
    expect(audited.rows).toEqual([{ n: 4 }]);
  });

  it.each(['code', 'nameEn', 'nameAr'])(
    'takes no amount in the %s of an activity',
    async (field) => {
      const main = await signedIn('main');
      const [calendar] = (await read(main)).calendars;
      const priced = activity(randomUUID(), 'A40', calendar?.id ?? '', { [field]: 'AED5000' });
      const refused = await send(
        main,
        `${BASE}/changes`,
        { upsertActivities: [priced] },
        { ifMatch: 4 },
      );
      expect(codeOf(refused)).toBe('MONEY_IN_TEXT');
      expect(refused.body).not.toContain('5000');
    },
  );

  it('keeps its calendars in the calendar table of spec 01, apart from other kinds', async () => {
    const main = await signedIn('main');
    const other = randomUUID();
    await run(
      `insert into calendar
         (tenant_id, project_id, id, kind, name, weekdays_off, holidays, extra_working_days,
          hours_per_day)
       values ($1, $2, $3, 'project', 'Office', '{7}', '{}', '{}', 8)`,
      [TENANT, PROJECT, other],
    );
    expect((await read(main)).calendars.map((c) => [c.name, c.hoursPerDay])).toEqual([
      ['Site week', 8],
    ]);
    const taken = await send(
      main,
      `${BASE}/changes`,
      {
        upsertCalendars: [
          {
            id: other,
            name: 'Taken',
            weekdaysOff: [],
            holidays: [],
            extraWorkingDays: [],
            hoursPerDay: 10,
          },
        ],
      },
      { ifMatch: 4 },
    );
    expect(codeOf(taken)).toBe('REFERENCE_INVALID');
    const kept = await run(`select name, kind from calendar where id = $1`, [other]);
    expect(kept.rows).toEqual([{ name: 'Office', kind: 'project' }]);
  });

  it.each(['consultant', 'developer'] as const)('lets the %s read and not write', async (party) => {
    const browser = await signedIn(party);
    expect((await read(browser)).activities).toHaveLength(1);
    const write = await send(
      browser,
      `${BASE}/changes`,
      { removeActivityIds: [SECOND] },
      { ifMatch: 4 },
    );
    expect(write.statusCode, write.body).toBe(403);
    expect((await send(browser, BASE, { projectStart: '2027-01-04' })).statusCode).toBe(403);
  });

  it('keeps the project last in the indexes the key checks must not use', async () => {
    const { rows } = await run(
      `select indexname, substring(indexdef from '\\((.*)\\)') as columns from pg_indexes
        where indexname in ('programme_activity_code_uq', 'programme_activity_node_idx')
        order by indexname`,
      [],
    );

    // Otherwise each link of a large import scans the whole project: 39,999 links, over 10 s.
    expect(rows).toEqual([
      { indexname: 'programme_activity_code_uq', columns: 'tenant_id, code, project_id' },
      { indexname: 'programme_activity_node_idx', columns: 'tenant_id, wbs_node_id, project_id' },
    ]);
  });

  it('does not show it to another contractor of the project', async () => {
    const browser = await signedIn('otherContractor');
    expect((await browser.request('GET', BASE)).statusCode).toBe(404);
    const write = await send(
      browser,
      `${BASE}/changes`,
      { removeActivityIds: [SECOND] },
      { ifMatch: 4 },
    );
    expect([403, 404]).toContain(write.statusCode);
    expect((await read(await signedIn('main'))).rowVersion).toBe(4);
  });

  it('lets a suspended main contractor read and not write', async () => {
    const status = (value: string) =>
      run(`update participants set status = $2 where id = $1`, [people.main.participantId, value]);
    await status('suspended');
    try {
      const main = await signedIn('main');
      expect((await read(main)).rowVersion).toBe(4);
      const write = await send(
        main,
        `${BASE}/changes`,
        { removeActivityIds: [SECOND] },
        { ifMatch: 4 },
      );
      expect(write.statusCode, write.body).toBe(403);
    } finally {
      await status('active');
    }
  });

  it('gives a second main contractor neither the breakdown nor the programme, and says why', async () => {
    const second = await signedIn('secondMain');
    const answers = [
      await second.request('GET', BASE),
      await second.request('GET', `${BASE}/nodes`),
      await second.request('GET', `${BASE}/export.xer`),
    ];

    expect(answers.map((a) => a.statusCode)).toEqual([404, 404, 404]);
    expect(answers.map((a) => a.json<{ code: string }>().code)).toEqual(
      Array<string>(3).fill('PROGRAMME_OF_ANOTHER_CONTRACTOR'),
    );
  });

  it.each([
    ['main', 200],
    ['consultant', 200],
    ['developer', 200],
    ['otherContractor', 404],
    ['outsider', 404],
  ] as const)('gives the %s the files of the programme or nothing', async (party, status) => {
    const session = await signedIn(party);
    const xer = await session.request('GET', `${BASE}/export.xer`);
    const xml = await session.request('GET', `${BASE}/export.xml`);
    expect((await session.request('GET', `${BASE}/nodes`)).statusCode).toBe(status);
    expect([xer.statusCode, xml.statusCode], xer.body).toEqual([status, status]);
    if (status !== 200) return;
    expect(xer.headers['content-disposition']).toBe('attachment; filename="programme.xer"');
    expect(xer.body.startsWith('ERMHDR\t')).toBe(true);
    expect(xml.body).toContain('<Project');
  });

  it('refuses an activity under a node that was removed', async () => {
    const main = await signedIn('main');
    const removed = randomUUID();
    await run(
      `insert into wbs_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, deleted_at,
          created_by, updated_by)
       select $1, tenant_id, project_id, id, 'package', 'GONE', 'Gone', '/ROOT/GONE', 1, now(),
              created_by, updated_by
         from wbs_nodes where id = $2`,
      [removed, NODE],
    );
    const before = await read(main);
    const answer = await send(
      main,
      `${BASE}/changes`,
      { upsertActivities: [activity(randomUUID(), 'Z1', calendarId, { wbsNodeId: removed })] },
      { ifMatch: before.rowVersion },
    );
    expect(codeOf(answer)).toBe('REFERENCE_INVALID');
  });

  it('does not tell a company outside the project that there is one', async () => {
    const browser = await signedIn('outsider');
    expect((await browser.request('GET', BASE)).statusCode).toBe(404);
    const write = await send(
      browser,
      `${BASE}/changes`,
      { removeActivityIds: [SECOND] },
      { ifMatch: 4 },
    );
    expect(write.statusCode).toBe(404);
  });
});
