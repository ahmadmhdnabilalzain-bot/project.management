import { randomUUID } from 'node:crypto';
import {
  issuedMinutesSchema,
  meetingDetailSchema,
  meetingMinutesSchema,
  type MeetingMinutesResponse,
} from '@pm/contracts';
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

/**
 * Minutes as signed-in browsers write and read them: the consultant that runs the weekly meeting,
 * the main contractor it invites, the client that only reads, and a company that was not invited.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

interface Party {
  readonly person: Person;
  readonly browser: Browser;
}
let database: ReturnType<MigratedPostgres['createAppDatabase']>;
let consultant: Party;
let contractor: Party;
let client: Party;
let outsider: Party;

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
  const party = async (partyType: string, role: string): Promise<Party> => {
    const person = await people.seat(PROJECT, { partyType, role });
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
const asCompany = (who: Party, statement: string) =>
  database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: who.person.organisationId },
    async (tx) => (await tx.execute(statement)).rows,
  );

const write = (
  who: Party,
  method: 'POST' | 'PUT',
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

const read = (who: Party, url: string) => who.browser.request('GET', url, {});

/** A meeting of the consultant with the contractor invited, run to the state `held`. */
async function meeting(code: string, { close = true } = {}) {
  const post = async (url: string, payload: object, version?: number) => {
    const answer = await write(consultant, 'POST', url, payload, version);
    expect([200, 201], answer.body).toContain(answer.statusCode);
    return meetingDetailSchema.parse(answer.json());
  };
  let found = await post(`${BASE}/meeting-series`, {
    code,
    type: 'weekly_progress',
    titleEn: 'Weekly progress',
    firstDate: inDays(1),
    time: '10:00',
    durationMin: 60,
    invitees: [
      { organisationId: contractor.person.organisationId, userId: contractor.person.userId },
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
      entries: found.attendees.map((one) => ({ attendeeId: one.id, attendance: 'present' })),
    },
    found.rowVersion,
  );
  expect(attendance.statusCode, attendance.body).toBe(200);
  found = meetingDetailSchema.parse(attendance.json());
  return post(`${url}/close`, {}, found.rowVersion);
}

const note = (textEn: string, more: object = {}) => ({
  itemKey: randomUUID(),
  kind: 'note',
  textEn,
  ...more,
});

const task = (textEn: string, action: object = {}) => ({
  ...note(textEn),
  kind: 'action',
  action: { organisationId: contractor.person.organisationId, dueOn: inDays(3), ...action },
});

const minutesUrl = (meetingId: string) => `${BASE}/meetings/${meetingId}/minutes`;

const parsed = (
  answer: { statusCode: number; body: string; json: () => unknown },
  status = 200,
) => {
  expect(answer.statusCode, answer.body).toBe(status);
  return meetingMinutesSchema.parse(answer.json());
};

/** Starts the draft and fills it; returns the page as the consultant sees it. */
async function drafted(meetingId: string, items: object[]): Promise<MeetingMinutesResponse> {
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

const issue = (who: Party, meetingId: string, version: number) =>
  write(who, 'POST', `${minutesUrl(meetingId)}/issue`, {}, version);

describe('the draft of the minutes', () => {
  it('is_written_by_the_company_that_runs_the_series_and_read_by_nobody_else', async () => {
    const held = await meeting('DRF');
    const page = await drafted(held.id, [note('Progress is on programme')]);
    expect(page.actions).toEqual(['editDraft', 'issue']);
    expect(page.draft?.items.map((item) => item.textEn)).toEqual(['Progress is on programme']);

    const theirs = parsed(await read(contractor, minutesUrl(held.id)));
    expect(theirs).toMatchObject({ draft: null, issued: null, actions: [] });
    for (const answer of [
      await write(contractor, 'POST', minutesUrl(held.id)),
      await write(contractor, 'PUT', `${minutesUrl(held.id)}/draft`, { items: [] }, 2),
      await issue(contractor, held.id, 2),
    ]) {
      expect(answer.statusCode, answer.body).toBe(403);
    }
  });

  it('does_not_exist_for_a_company_that_was_not_invited', async () => {
    const held = await meeting('NOT');
    await drafted(held.id, [note('Progress')]);
    expect((await read(outsider, minutesUrl(held.id))).statusCode).toBe(404);
    expect((await write(outsider, 'POST', minutesUrl(held.id))).statusCode).toBe(404);
  });

  it('refuses_an_amount_and_a_stale_version', async () => {
    const held = await meeting('MNY');
    const page = await drafted(held.id, [note('Progress')]);
    const url = `${minutesUrl(held.id)}/draft`;
    const money = await write(
      consultant,
      'PUT',
      url,
      { items: [note('Agreed variation of AED 250,000')] },
      page.draft?.rowVersion,
    );
    expect(money.statusCode, money.body).toBe(422);
    expect(money.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    const stale = await write(consultant, 'PUT', url, { items: [] }, 1);
    expect(stale.statusCode, stale.body).toBe(409);
  });
});

describe('issuing the minutes', () => {
  it('gives_each_company_the_items_it_may_read_and_numbers_the_actions', async () => {
    const held = await meeting('ISS');
    const page = await drafted(held.id, [
      note('Progress is on programme'),
      note('Kept inside the consultant', { visibility: 'restricted' }),
      note('For the contractor alone', {
        visibility: 'restricted',
        taggedOrganisationIds: [contractor.person.organisationId],
      }),
      task('Send the method statement', { userId: contractor.person.userId, checkOn: inDays(4) }),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    expect(issued.draft).toBeNull();
    expect(issued.actions).toEqual([]);
    expect(issued.issued?.items).toHaveLength(4);

    const theirs = parsed(await read(contractor, minutesUrl(held.id))).issued;
    expect(theirs?.items.map((item) => item.textEn)).toEqual([
      'Progress is on programme',
      'For the contractor alone',
      'Send the method statement',
    ]);
    const action = theirs?.items[2]?.action;
    expect(action).toMatchObject({
      organisationId: contractor.person.organisationId,
      personName: 'Person',
      dueOn: inDays(3),
      checkOrganisationId: consultant.person.organisationId,
      checkOn: inDays(4),
      status: 'open',
    });
    expect(action?.ref).toMatch(/^ACT-TWR-.+-ISS-0*1$/);
    expect(theirs?.attendees).toEqual([
      expect.objectContaining({ personName: 'Person', attendance: 'present' }),
    ]);

    // The client was not invited: no meeting, but the open items by the minutes' own id.
    expect((await read(client, minutesUrl(held.id))).statusCode).toBe(404);
    const url = `${BASE}/minutes/${theirs?.id}`;
    const answer = await read(client, url);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(issuedMinutesSchema.parse(answer.json()).items.map((item) => item.textEn)).toEqual([
      'Progress is on programme',
      'Send the method statement',
    ]);
    expect((await read(outsider, url)).statusCode).toBe(404);
  });

  it('refuses_a_version_that_is_not_the_one_read', async () => {
    const held = await meeting('STL');
    const page = await drafted(held.id, [note('Progress')]);
    const early = await issue(consultant, held.id, (page.draft?.rowVersion ?? 0) - 1);
    expect(early.statusCode, early.body).toBe(409);
    expect(parsed(await read(consultant, minutesUrl(held.id))).issued).toBeNull();
  });

  it('freezes_what_was_issued', async () => {
    const held = await meeting('FRZ');
    const page = await drafted(held.id, [note('Progress')]);
    const version = page.draft?.rowVersion ?? 0;
    parsed(await issue(consultant, held.id, version));
    for (const answer of [
      await write(consultant, 'POST', minutesUrl(held.id)),
      await write(consultant, 'PUT', `${minutesUrl(held.id)}/draft`, { items: [] }, version),
      await issue(consultant, held.id, version),
    ]) {
      expect(answer.statusCode, answer.body).toBe(409);
    }
    await expect(
      asCompany(consultant, `update meeting_minute_items set text_en = 'Changed'`),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('keeps_the_draft_and_the_restricted_item_from_others_in_the_database_itself', async () => {
    const held = await meeting('RLS');
    const page = await drafted(held.id, [note('Ours alone', { visibility: 'restricted' })]);
    const drafts = `select id from meeting_minute_drafts where meeting_id = '${held.id}'`;
    expect(await asCompany(consultant, drafts)).toHaveLength(1);
    expect(await asCompany(contractor, drafts)).toEqual([]);

    parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    const items = `select i.text_en from meeting_minute_items i
      join meeting_minutes m on m.id = i.minutes_id where m.meeting_id = '${held.id}'`;
    expect(await asCompany(consultant, items)).toHaveLength(1);
    expect(await asCompany(contractor, items)).toEqual([]);
    expect(await asCompany(outsider, items)).toEqual([]);
  });

  it('refuses_what_is_not_complete', async () => {
    const held = await meeting('INC');
    const url = `${minutesUrl(held.id)}/draft`;
    let version = (await drafted(held.id, [])).draft?.rowVersion ?? 0;
    const cases: [string, object[]][] = [
      ['no item', []],
      ['a decision of no side', [note('Agreed', { kind: 'decision' })]],
      [
        'a tagged company that is not on the project',
        [note('For them', { taggedOrganisationIds: [randomUUID()] })],
      ],
    ];
    for (const [name, items] of cases) {
      version =
        parsed(await write(consultant, 'PUT', url, { items }, version)).draft?.rowVersion ?? 0;
      const answer = await issue(consultant, held.id, version);
      expect(answer.statusCode, `${name}: ${answer.body}`).toBe(422);
      expect(answer.json()).toMatchObject({ code: 'MINUTES_INVALID' });
    }
  });

  it('is_not_done_while_the_meeting_is_still_open', async () => {
    const coming = await meeting('OPEN', { close: false });
    const base = `${BASE}/meetings/${coming.id}`;
    let version = coming.rowVersion;
    for (const [path, body] of [
      ['agenda-items', { titleEn: 'Progress' }],
      ['issue-agenda', {}],
      ['open', {}],
    ] as const) {
      const answer = await write(consultant, 'POST', `${base}/${path}`, body, version);
      version = meetingDetailSchema.parse(answer.json()).rowVersion;
    }
    const page = await drafted(coming.id, [note('Progress')]);
    expect(page.actions).toEqual(['editDraft']);
    const early = await issue(consultant, coming.id, page.draft?.rowVersion ?? 0);
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'MEETING_STATE_INVALID' });
  });

  it('refuses_an_action_nobody_can_be_asked_to_do', async () => {
    const held = await meeting('ACT');
    const url = `${minutesUrl(held.id)}/draft`;
    let version = (await drafted(held.id, [])).draft?.rowVersion ?? 0;
    const cases: [string, object][] = [
      ['a company not on the project', task('A', { organisationId: randomUUID() })],
      ['a person who did not attend', task('B', { userId: outsider.person.userId })],
      ['no company', { ...note('C'), kind: 'action' }],
      ['a day before the meeting', task('D', { dueOn: inDays(-3) })],
      ['a check before the due date', task('E', { checkOn: inDays(1) })],
    ];
    for (const [name, item] of cases) {
      version =
        parsed(await write(consultant, 'PUT', url, { items: [item] }, version)).draft?.rowVersion ??
        0;
      const answer = await issue(consultant, held.id, version);
      expect(answer.statusCode, `${name}: ${answer.body}`).toBe(422);
      expect(answer.json()).toMatchObject({ code: 'ACTION_OWNER_INVALID' });
    }
  });

  it('waits_for_the_meeting_to_be_held', async () => {
    const coming = await meeting('SOON', { close: false });
    const early = await write(consultant, 'POST', minutesUrl(coming.id));
    expect(early.statusCode, early.body).toBe(422);
  });
});
