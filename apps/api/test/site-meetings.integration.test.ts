import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  meetingDetailSchema,
  type MeetingDetailResponse,
  meetingListSchema,
  myMeetingsSchema,
  problemDetailsSchema,
} from '@pm/contracts';
import type { PartyType, Principal, RoleId } from '@pm/policy';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import {
  ORG_A,
  PROJECT_A1,
  seedTenantsAndProjects,
  TENANT_A,
} from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// Slice M06-2a against a real Postgres as pm_app: a chair runs a meeting series over HTTP, and
// an organisation that was not invited cannot tell that it exists.

const INVITED = 'aaaaaaaa-0000-4000-8000-000000000001';
const OUTSIDER = 'aaaaaaaa-0000-4000-8000-000000000002';
const RECORD_ONLY = 'aaaaaaaa-0000-4000-8000-000000000003';
const USERS: Record<string, string> = {
  [ORG_A]: '11111111-1111-4111-8111-111111111111',
  [INVITED]: '11111111-1111-4111-8111-222222222222',
  [OUTSIDER]: '11111111-1111-4111-8111-333333333333',
};
const P = `/api/v1/projects/${PROJECT_A1}`;

let postgres: MigratedPostgres;
let database: Database;
let app: NestFastifyApplication;
let caller: Principal;

const principalOf = (
  orgId: string,
  roleId: RoleId = orgId === INVITED ? 'resident_engineer' : 'project_manager',
): Principal => ({
  tenantId: TENANT_A,
  userId: USERS[orgId] ?? '',
  orgId,
  partyType: (orgId === INVITED ? 'consultant' : 'contractor') satisfies PartyType,
  partyTypeId: orgId === INVITED ? 'lead_consultant' : 'main_contractor',
  assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT_A1 } }],
});

/** The first Tuesday at least a week ahead: a working day, never in the past. */
const tuesday = (weeks = 1): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + ((9 - date.getUTCDay()) % 7) + 7 * weeks);
  return date.toISOString().slice(0, 10);
};

const series = (code: string, overrides: object = {}) => ({
  code,
  type: 'weekly_progress',
  titleEn: 'Weekly progress meeting',
  recurrenceRrule: 'FREQ=WEEKLY',
  firstDate: tuesday(),
  time: '10:00',
  durationMin: 60,
  venueText: 'Site office',
  invitees: [{ organisationId: INVITED }, { organisationId: RECORD_ONLY }],
  ...overrides,
});

const post = (url: string, payload: object = {}, ifMatch?: string) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
  });
const get = (url: string) => app.inject({ method: 'GET', url });
const codeOf = (response: { json: () => unknown }) =>
  problemDetailsSchema.parse(response.json()).code;

async function createSeries(code: string, overrides: object = {}): Promise<MeetingDetailResponse> {
  const response = await post(`${P}/meeting-series`, series(code, overrides));
  expect(response.statusCode, response.body).toBe(201);
  return meetingDetailSchema.parse(response.json());
}

/** Runs one command at the meeting's current version and returns the new state. */
async function run(
  meeting: MeetingDetailResponse,
  step: string,
  payload: object = {},
  method: 'POST' | 'PUT' = 'POST',
): Promise<MeetingDetailResponse> {
  const response = await app.inject({
    method,
    url: `${P}/meetings/${meeting.id}/${step}`,
    payload,
    headers: { 'if-match': `"${meeting.rowVersion}"` },
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return meetingDetailSchema.parse(response.json());
}

const listed = async () =>
  meetingListSchema.parse((await get(`${P}/meetings`)).json()).items.map((item) => item.ref);

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  for (const userId of Object.values(USERS)) {
    await postgres.adminPool.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Meeting person')`,
      [userId, TENANT_A],
    );
  }
  for (const [id, name] of [
    [INVITED, 'Invited Consultant'],
    [OUTSIDER, 'Uninvited Contractor'],
    [RECORD_ONLY, 'Paper Only Supplier'],
  ]) {
    await postgres.adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, '{lead_consultant}')`,
      [id, TENANT_A, name],
    );
  }
  // The same invited person also works for the outsider company.
  for (const [userId, orgId] of [
    ...Object.entries(USERS).map(([orgId, userId]) => [userId, orgId]),
    [USERS[INVITED], OUTSIDER],
  ]) {
    await postgres.adminPool.query(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`,
      [TENANT_A, userId, orgId],
    );
  }
  for (const [orgId, partyType, access] of [
    [ORG_A, 'main_contractor', 'user'],
    [INVITED, 'lead_consultant', 'user'],
    [OUTSIDER, 'main_contractor', 'user'],
    [RECORD_ONLY, 'supplier', 'record_only'],
  ]) {
    await postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [TENANT_A, PROJECT_A1, orgId, partyType, access],
    );
  }
  database = postgres.createAppDatabase(5);

  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      withScope: database.withScope.bind(database),
      withTenant: database.withTenant.bind(database),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      Object.assign(request, { principal: caller });
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

beforeEach(() => {
  caller = principalOf(ORG_A);
});

describe('a chair runs a weekly meeting', () => {
  it('goes_from_series_to_held_and_numbers_the_next_one', async () => {
    let meeting = await createSeries('PRG');
    expect(meeting).toMatchObject({ status: 'scheduled', sequenceNo: 1, needsMove: false });
    expect(meeting.ref).toMatch(/^MOM-.+-[0-9A-F]{6}-PRG-0001$/);
    expect(meeting.attendees.map((a) => a.organisationId)).toEqual([INVITED, RECORD_ONLY]);

    meeting = await run(meeting, 'agenda-items', { titleEn: 'Safety', timeMin: 10 });
    meeting = await run(meeting, 'issue-agenda');
    meeting = await run(meeting, 'open');
    const early = await post(`${P}/meetings/${meeting.id}/close`, {}, `"${meeting.rowVersion}"`);
    expect([early.statusCode, codeOf(early)]).toEqual([422, 'ATTENDANCE_INCOMPLETE']);
    meeting = await run(
      meeting,
      'attendance',
      { entries: meeting.attendees.map((a) => ({ attendeeId: a.id, attendance: 'present' })) },
      'PUT',
    );
    meeting = await run(meeting, 'close');
    expect(meeting.status).toBe('held');

    const refs = await listed();
    expect(refs.filter((ref) => ref.includes('-PRG-'))).toHaveLength(2);
    expect(refs.at(-1)).toMatch(/0002$/);
    const audit = await postgres.adminPool.query<{ action: string }>(
      `select action from audit_event where record_id = $1`,
      [meeting.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['meeting.generated', 'meeting.held', 'attendance.recorded']),
    );
  });

  it('keeps_the_number_of_a_cancelled_meeting_and_makes_the_next', async () => {
    const meeting = await createSeries('HSE', { type: 'hse' });
    const cancelled = await run(meeting, 'cancel', { reason: 'Site closed for the day' });
    expect(cancelled).toMatchObject({ status: 'cancelled', sequenceNo: 1 });
    const mine = meetingListSchema.parse(
      (await get(`${P}/meetings?seriesId=${meeting.seriesId}`)).json(),
    ).items;
    expect(mine.map((m) => [m.sequenceNo, m.status, m.date])).toEqual([
      [1, 'cancelled', tuesday()],
      [2, 'scheduled', tuesday(2)],
    ]);
  });

  it('moves_a_meeting_without_moving_its_number_and_warns_off_a_weekend', async () => {
    const meeting = await createSeries('TCO');
    const friday = new Date(`${tuesday(2)}T00:00:00Z`);
    friday.setUTCDate(friday.getUTCDate() + 5);
    const sunday = friday.toISOString().slice(0, 10);
    const body = { date: sunday, time: '09:00', reason: 'Client is away' };
    const refused = await post(
      `${P}/meetings/${meeting.id}/reschedule`,
      body,
      `"${meeting.rowVersion}"`,
    );
    expect(refused.statusCode).toBe(400);
    const moved = await run(meeting, 'reschedule', { ...body, acknowledgeNonWorkingDay: true });
    expect([moved.date, moved.ref]).toEqual([sunday, meeting.ref]);
  });

  it('refuses_a_step_out_of_order_a_stale_version_and_money_in_a_title', async () => {
    const meeting = await createSeries('CLT', { recurrenceRrule: null });
    const early = await post(`${P}/meetings/${meeting.id}/open`, {}, `"${meeting.rowVersion}"`);
    expect([early.statusCode, codeOf(early)]).toEqual([422, 'MEETING_STATE_INVALID']);
    const stale = await post(`${P}/meetings/${meeting.id}/cancel`, { reason: 'x' }, '"99"');
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);
    const money = await post(`${P}/meeting-series`, series('MNY', { titleEn: 'Pay AED 5000' }));
    expect([money.statusCode, codeOf(money)]).toEqual([422, 'MONEY_IN_TEXT']);
  });

  it('invites_a_person_only_as_a_member_of_that_organisation', async () => {
    const invitee = (userId: string | undefined) => [{ organisationId: INVITED, userId }];
    for (const userId of [USERS[ORG_A], '99999999-9999-4999-8999-999999999999']) {
      const refused = await post(
        `${P}/meeting-series`,
        series('PPL', { invitees: invitee(userId) }),
      );
      expect([refused.statusCode, codeOf(refused)]).toEqual([400, 'VALIDATION_FAILED']);
    }
    const meeting = await createSeries('PPL', { invitees: invitee(USERS[INVITED]) });
    expect(meeting.attendees.map((a) => a.userId)).toEqual([USERS[INVITED]]);
  });

  it('gives_concurrent_series_their_own_gap_free_numbers', async () => {
    const codes = Array.from({ length: 8 }, (_, index) => `C${index}`);
    const made = await Promise.all(codes.map((code) => createSeries(code)));
    expect(made.map((meeting) => meeting.sequenceNo)).toEqual(codes.map(() => 1));
  });
});

describe('who can know a meeting exists', () => {
  let meeting: MeetingDetailResponse;

  beforeAll(async () => {
    caller = principalOf(ORG_A);
    meeting = await createSeries('ISO');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'Private until issued' });
  });

  it('shows_the_invited_company_the_meeting_but_no_unissued_agenda', async () => {
    caller = principalOf(INVITED);
    const first = await get(`${P}/meetings/${meeting.id}`);
    expect(first.statusCode, first.body).toBe(200);
    const seen = meetingDetailSchema.parse(first.json());
    expect([seen.ref, seen.agenda]).toEqual([meeting.ref, []]);

    caller = principalOf(ORG_A);
    meeting = await run(meeting, 'issue-agenda');
    caller = principalOf(INVITED);
    const issued = meetingDetailSchema.parse((await get(`${P}/meetings/${meeting.id}`)).json());
    expect(issued.agenda.map((item) => item.titleEn)).toEqual(['Private until issued']);
  });

  it('tells_an_uninvited_company_nothing_at_all', async () => {
    caller = principalOf(OUTSIDER);
    expect(await listed()).toEqual([]);
    const one = await get(`${P}/meetings/${meeting.id}`);
    const none = await get(`${P}/meetings/${RECORD_ONLY}`);
    expect([one.statusCode, codeOf(one)]).toEqual([none.statusCode, codeOf(none)]);
    expect(one.statusCode).toBe(404);
    const write = await post(`${P}/meetings/${meeting.id}/open`, {}, '"1"');
    expect(write.statusCode).toBe(404);
  });

  it('does_not_let_an_invited_company_change_it', async () => {
    caller = principalOf(INVITED);
    const response = await post(`${P}/meetings/${meeting.id}/open`, {}, `"${meeting.rowVersion}"`);
    expect(response.statusCode).toBe(403);
  });

  it('lets_a_second_chair_use_the_same_code_and_learn_nothing', async () => {
    caller = principalOf(INVITED);
    const mine = await createSeries('ISO', { invitees: [{ organisationId: ORG_A }] });
    expect(mine.sequenceNo).toBe(1);
    // The same code and sequence, and still one number for one meeting.
    const parts = (ref: string) => ref.split('-').slice(-3);
    expect(parts(mine.ref).slice(1)).toEqual(parts(meeting.ref).slice(1));
    expect(mine.ref).not.toBe(meeting.ref);
    const again = await post(`${P}/meeting-series`, series('ISO'));
    expect(again.statusCode).toBe(400);
  });

  it.each([
    [
      'an attendee',
      (orgId: string, m: MeetingDetailResponse): SQL =>
        sql`insert into meeting_attendees (tenant_id, project_id, owner_org_id, record_id, organisation_id)
            values (${TENANT_A}, ${PROJECT_A1}, ${orgId}, ${m.id}, ${OUTSIDER})`,
    ],
    [
      'a meeting of the series',
      (orgId: string, m: MeetingDetailResponse): SQL =>
        sql`insert into meetings (id, tenant_id, project_id, owner_org_id, series_id, sequence_no,
              ref, occurrence_date, scheduled_at, created_by, updated_by)
            values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${orgId}, ${m.seriesId}, 99,
              'X', '2099-01-01', now(), ${USERS[orgId]}, ${USERS[orgId]})`,
    ],
  ])('refuses_an_invited_company_that_writes_%s_as_its_own', async (_what, statement) => {
    // Past the API: the database alone must keep a meeting's rows with its chair.
    const scope = { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: INVITED };
    await expect(
      database.withScope(scope, (tx) => tx.execute(statement(INVITED, meeting))),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it('gives_the_calendar_file_to_the_invited_and_nothing_to_others', async () => {
    const url = `${P}/meetings/${meeting.id}/invitation.ics`;
    caller = principalOf(INVITED);
    const file = await get(url);
    expect([file.statusCode, file.headers['content-type']]).toEqual([
      200,
      'text/calendar; charset=utf-8',
    ]);
    expect(file.body).toContain('SUMMARY:Weekly progress meeting\r\n');
    expect(file.body).toContain('LOCATION:Site office\r\n');
    expect(file.body).not.toContain(meeting.ref);
    expect(file.body).not.toContain('Private until issued');

    caller = principalOf(OUTSIDER);
    expect((await get(url)).statusCode).toBe(404);
  });

  it('grants_the_record_only_company_nothing', async () => {
    const grants = await postgres.adminPool.query(
      'select 1 from record_party_grant where org_id = $1',
      [RECORD_ONLY],
    );
    expect(grants.rowCount).toBe(0);
  });
});

describe('my meetings', () => {
  const window = () => `from=${tuesday(1)}&to=${tuesday(1)}`;
  const mine = async () => {
    const response = await get(`/api/v1/me/meetings?${window()}`);
    expect(response.statusCode, response.body).toBe(200);
    return myMeetingsSchema.parse(response.json()).items;
  };
  const named = () => mine().then((items) => items.map((item) => item.meetingId));
  let meeting: MeetingDetailResponse;

  beforeAll(async () => {
    caller = principalOf(ORG_A);
    meeting = await createSeries('MYM', {
      invitees: [{ organisationId: INVITED, userId: USERS[INVITED] }],
    });
  });

  it('lists_the_meetings_that_name_the_caller_with_only_what_an_invitation_says', async () => {
    // A role without meeting:view, and no permission on the project: the attendee row is enough.
    caller = principalOf(INVITED, 'qa_qc_engineer');
    const items = await mine();
    const item = items.find((one) => one.meetingId === meeting.id);
    expect(item).toMatchObject({
      projectId: PROJECT_A1,
      titleEn: 'Weekly progress meeting',
      venueText: 'Site office',
      status: 'scheduled',
    });
    expect(Object.keys(item ?? {}).sort()).toEqual(
      ['durationMin', 'meetingId', 'projectId', 'projectName', 'scheduledAt', 'status']
        .concat(['titleAr', 'titleEn', 'venueText'])
        .sort(),
    );
    expect((await get(`${P}/meetings/${meeting.id}`)).statusCode).not.toBe(200);
  });

  it('shows_nothing_to_a_colleague_who_is_not_named_or_to_the_same_person_elsewhere', async () => {
    caller = principalOf(ORG_A);
    expect(await named()).not.toContain(meeting.id);
    caller = { ...principalOf(OUTSIDER), userId: USERS[INVITED] ?? '' };
    expect(await named()).toEqual([]);
  });

  it.each([
    ['removed', `update participants set status = 'removed' where organisation_id = $1`],
    ['suspended', `update participants set status = 'suspended' where organisation_id = $1`],
  ])('follows_the_seat_of_a_%s_company', async (status, change) => {
    caller = principalOf(INVITED);
    await postgres.adminPool.query(change, [INVITED]);
    try {
      // A suspended company still reads; a removed one sees nothing.
      expect((await named()).includes(meeting.id)).toBe(status === 'suspended');
    } finally {
      await postgres.adminPool.query(
        `update participants set status = 'active' where organisation_id = $1`,
        [INVITED],
      );
    }
  });

  it('drops_a_meeting_once_the_person_is_taken_off_the_list', async () => {
    caller = principalOf(INVITED);
    expect(await named()).toContain(meeting.id);
    await postgres.adminPool.query(`delete from meeting_attendees where record_id = $1`, [
      meeting.id,
    ]);
    expect(await named()).not.toContain(meeting.id);
  });

  it('refuses_an_explicit_deny_a_former_member_and_an_unbounded_period', async () => {
    const base = principalOf(INVITED);
    caller = {
      ...base,
      assignments: base.assignments.map((one) => ({ ...one, deny: ['meeting:view' as const] })),
    };
    expect((await get(`/api/v1/me/meetings?${window()}`)).statusCode).toBe(403);
    caller = principalOf(INVITED);
    expect((await get('/api/v1/me/meetings?from=2026-01-01&to=2028-01-01')).statusCode).toBe(400);
    caller = { ...base, userId: USERS[ORG_A] ?? '' };
    expect((await get(`/api/v1/me/meetings?${window()}`)).statusCode).toBe(403);
  });
});
