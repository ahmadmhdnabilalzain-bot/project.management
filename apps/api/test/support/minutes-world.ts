import { randomUUID } from 'node:crypto';
import {
  meetingDetailSchema,
  meetingMinutesSchema,
  type MeetingMinutesResponse,
} from '@pm/contracts';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import { meetingNoticeDelivery } from './meeting-notices.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

/**
 * A meeting as signed-in browsers see it: the consultant that runs the series, the main contractor
 * it invites, the client that only reads, and a company that was not invited.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
export const BASE = `/api/v1/projects/${PROJECT}`;
const DAY = 86_400_000;
export const inDays = (days: number) => dubaiDateOf(new Date(Date.now() + days * DAY));

export interface Party {
  readonly person: Person;
  readonly browser: Browser;
}
let database: ReturnType<MigratedPostgres['createAppDatabase']>;
/** Hands the meeting events of the outbox to the notification planner. */
export const deliverNotices = async (): Promise<void> => {
  await meetingNoticeDelivery(fixture, database, TENANT, PROJECT)();
};

/** Another signed-in company on the project, for a test that changes how it stands. */
export let party: (partyType: string, role: string) => Promise<Party>;

/** A company on the project with no login, which the main contractor acts for (L-061). */
export const recordOnly = async (name: string): Promise<string> => {
  const id = randomUUID();
  await fixtureRun(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, '{domestic_subcontractor}')`,
    [id, TENANT, name],
  );
  await fixtureRun(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status, access_mode)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'active', 'record_only')`,
    [randomUUID(), TENANT, PROJECT, id],
  );
  return id;
};

export const setStanding = async (who: Party, status: 'active' | 'suspended' | 'removed') => {
  await fixtureRun(`update participants set status = $2 where id = $1`, [
    who.person.participantId,
    status,
  ]);
};

/** Another signed-in person of a company that is already on the project. */
export let colleagueOf: (who: Party, role: string) => Promise<Party>;

/** Gives the person another role, held to one discipline. */
export const limitTo = async (who: Party, role: string, discipline: string): Promise<void> => {
  await fixtureRun(
    `update project_member_roles set role_key = $2, abac_conditions = $3
      where project_member_id = (select id from project_members where user_id = $1)`,
    [who.person.userId, role, JSON.stringify({ disciplines: [discipline], locations: 'all' })],
  );
};

/** A further place of a company on the project, beside the one it signs in with. */
export const alsoSeat = async (
  organisationId: string,
  partyType: string,
  { status = 'active', accessMode = 'user' } = {},
): Promise<void> => {
  await fixtureRun(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status, access_mode)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType, status, accessMode],
  );
};

/** Runs `work` while the administrator holds a row, so that requests queue behind it. */
export const holding = async <T>(
  text: string,
  values: unknown[],
  /** `waiters` resolves once that many other sessions wait for a lock. */
  work: (waiters: (count: number) => Promise<void>) => Promise<T>,
): Promise<T> => {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(text, values);
    return await work(async (count) => {
      await vi.waitFor(
        async () => {
          const { rows } = await fixture.adminPool.query<{ n: string }>(
            `select count(*) as n from pg_stat_activity where wait_event_type = 'Lock'`,
          );
          expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(count);
        },
        { timeout: 15_000, interval: 50 },
      );
    });
  } finally {
    await client.query('commit');
    client.release();
  }
};

/** For a test that has to move a stored date into the past. */
export const fixtureRun = (text: string, values: unknown[]) =>
  fixture.adminPool.query(text, values);
/** The application's own connection, for a job the worker would run. */
export const workerDatabase = () => database;
export let consultant: Party;
export let contractor: Party;
export let client: Party;
export let outsider: Party;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  const people = seatsOn(run, TENANT);
  database = fixture.createAppDatabase(2);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  party = async (partyType, role) => {
    const person = await people.seat(PROJECT, { partyType, role });
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    return { person, browser };
  };
  colleagueOf = async (who, role) => {
    const person = await people.colleague(PROJECT, who.person, role);
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    return { person, browser };
  };
  consultant = await party('lead_consultant', 'resident_engineer');
  contractor = await party('main_contractor', 'project_manager');
  client = await party('developer', 'developer_representative');
  outsider = await party('main_contractor', 'project_manager');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** A statement as the database itself answers it, in one company's own scope. */
export const asCompany = (who: Party, statement: string) =>
  database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: who.person.organisationId },
    async (tx) => (await tx.execute(statement)).rows,
  );

export const write = (
  who: Party,
  method: 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload: object = {},
  version?: number,
) =>
  who.browser.request(
    method,
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
    },
    undefined,
    payload,
  );

export const read = (who: Party, url: string) => who.browser.request('GET', url, {});

/** A meeting of the consultant with the contractor invited, run to the state `held`. */
export async function meeting(
  code: string,
  { close = true, alsoInvite = [] as readonly Party[], attendance: marked = 'present' } = {},
) {
  const post = async (url: string, payload: object, version?: number) => {
    const answer = await write(consultant, 'POST', url, payload, version);
    expect([200, 201], answer.body).toContain(answer.statusCode);
    return meetingDetailSchema.parse(answer.json());
  };
  let found = await post(`${BASE}/meeting-series`, {
    code,
    type: 'weekly_progress',
    titleEn: 'Weekly progress',
    recurrenceRrule: 'FREQ=WEEKLY',
    firstDate: inDays(1),
    time: '10:00',
    durationMin: 60,
    invitees: [
      { organisationId: contractor.person.organisationId, userId: contractor.person.userId },
      ...alsoInvite.map(({ person }) => ({
        organisationId: person.organisationId,
        userId: person.userId,
      })),
    ],
  });
  if (!close) return found;
  const url = `${BASE}/meetings/${found.id}`;
  found = await post(`${url}/agenda-items`, { titleEn: 'Progress' }, found.rowVersion);
  found = await post(`${url}/issue-agenda`, {}, found.rowVersion);
  found = await post(`${url}/open`, {}, found.rowVersion);
  const attendance = await write(
    consultant,
    'PUT',
    `${url}/attendance`,
    {
      entries: found.attendees.map((one) => ({ attendeeId: one.id, attendance: marked })),
    },
    found.rowVersion,
  );
  expect(attendance.statusCode, attendance.body).toBe(200);
  found = meetingDetailSchema.parse(attendance.json());
  return post(`${url}/close`, {}, found.rowVersion);
}

export const note = (textEn: string, more: object = {}) => ({
  itemKey: randomUUID(),
  kind: 'note',
  textEn,
  ...more,
});

export const task = (textEn: string, action: object = {}) => ({
  ...note(textEn),
  kind: 'action',
  action: { organisationId: contractor.person.organisationId, dueOn: inDays(3), ...action },
});

export const minutesUrl = (meetingId: string) => `${BASE}/meetings/${meetingId}/minutes`;

export const parsed = (
  answer: { statusCode: number; body: string; json: () => unknown },
  status = 200,
) => {
  expect(answer.statusCode, answer.body).toBe(status);
  return meetingMinutesSchema.parse(answer.json());
};

/** Starts the draft and fills it; returns the page as the consultant sees it. */
export async function drafted(meetingId: string, items: object[]): Promise<MeetingMinutesResponse> {
  const started = parsed(await write(consultant, 'POST', minutesUrl(meetingId)), 201);
  return parsed(
    await write(
      consultant,
      'PUT',
      `${minutesUrl(meetingId)}/draft`,
      { items },
      started.draft?.rowVersion,
    ),
  );
}

export const issue = (who: Party, meetingId: string, version: number) =>
  write(who, 'POST', `${minutesUrl(meetingId)}/issue`, {}, version);
