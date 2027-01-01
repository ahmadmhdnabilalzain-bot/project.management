import { randomUUID } from 'node:crypto';
import type { Programme, ProgrammeReceipt } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The programme as signed-in browsers of each party reach it. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
const people = {} as Record<Party, Person>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const NODE = randomUUID();
const FOREIGN_NODE = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/programme`;

const PARTIES = {
  main: ['main_contractor', 'project_manager'],
  consultant: ['supervision_consultant', 'resident_engineer'],
  developer: ['developer', 'developer_representative'],
  otherContractor: ['enabling_contractor', 'project_manager'],
  outsider: ['main_contractor', 'project_manager'],
} as const;
type Party = keyof typeof PARTIES;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Villa', 'VIL')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  // Site status is written from construction on (the stage gate of the schedule resource).
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const seats = seatsOn(run, TENANT);
  for (const [party, [partyType, role]] of Object.entries(PARTIES)) {
    const person = await seats.seat(party === 'outsider' ? OTHER_PROJECT : PROJECT);
    await run(`update organisations set party_types = array[$2::text] where id = $1`, [
      person.organisationId,
      partyType,
    ]);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await run(
      `update project_member_roles set role_key = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [person.participantId, role],
    );
    people[party as Party] = person;
  }
  for (const [id, project] of [
    [NODE, PROJECT],
    [FOREIGN_NODE, OTHER_PROJECT],
  ]) {
    await run(
      `insert into wbs_nodes
         (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'project', 'ROOT', 'Root', '/ROOT', 0, $4, $4)`,
      [id, TENANT, project, people.main.userId],
    );
  }
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

async function signedIn(party: Party): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(people[party].subject);
  return browser;
}

const send = (
  browser: Browser,
  url: string,
  payload: object,
  options: { ifMatch?: number; key?: string } = {},
) =>
  browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${options.key ?? randomUUID()}"`,
      ...(options.ifMatch === undefined ? {} : { 'if-match': `"${options.ifMatch}"` }),
    },
    undefined,
    payload,
  );

const read = async (browser: Browser): Promise<Programme> => {
  const response = await browser.request('GET', BASE);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Programme>();
};

const activity = (id: string, code: string, calendarId: string, more: object = {}) => ({
  id,
  wbsNodeId: NODE,
  code,
  nameEn: code,
  nameAr: null,
  kind: 'task',
  durationDays: 3,
  calendarId,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: null,
  ...more,
});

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
