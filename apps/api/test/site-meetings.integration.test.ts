import {
  meetingDetailSchema,
  type MeetingDetailResponse,
  meetingListSchema,
  myMeetingsSchema,
} from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  actAs,
  codeOf,
  createSeries,
  database,
  get,
  INVITED,
  listed,
  ORG_A,
  OUTSIDER,
  P,
  post,
  postgres,
  principalOf,
  PROJECT_A1,
  RECORD_ONLY,
  SECOND_CHAIR,
  run,
  series,
  startMeetingApp,
  stopMeetingApp,
  TENANT_A,
  tuesday,
  USERS,
} from './support/meeting-fixture.js';
import { grantLockWhenAuditing } from './support/lock-order.js';

// Slice M06-2a: a chair runs a meeting series over HTTP, and an organisation that was not invited
// cannot tell that it exists.

beforeAll(startMeetingApp);
afterAll(stopMeetingApp);

beforeEach(() => {
  actAs(principalOf(ORG_A));
});

describe('a chair runs a weekly meeting', () => {
  it('goes_from_series_to_held_and_numbers_the_next_one', async () => {
    let meeting = await createSeries('PRG');
    expect(meeting).toMatchObject({ status: 'scheduled', sequenceNo: 1, needsMove: false });
    expect(meeting.ref).toMatch(/^MOM-.+-OA-PRG-0001$/);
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

  // The next meeting of the series is granted while the command runs: grant lock, then audit, the
  // order of a removal, so the two cannot deadlock.
  it('takes_the_grant_lock_before_the_audit_chain_when_it_ends_a_meeting', async () => {
    const meeting = await createSeries('LCK');

    const mode = await grantLockWhenAuditing(
      postgres.adminPool,
      { tenantId: TENANT_A, projectId: PROJECT_A1 },
      () => run(meeting, 'cancel', { reason: 'Site closed for the day' }),
    );

    expect(mode).toBe('ShareLock');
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
    actAs(principalOf(ORG_A));
    meeting = await createSeries('ISO');
    meeting = await run(meeting, 'agenda-items', { titleEn: 'Private until issued' });
  });

  it('shows_the_invited_company_the_meeting_but_no_unissued_agenda', async () => {
    actAs(principalOf(INVITED));
    const first = await get(`${P}/meetings/${meeting.id}`);
    expect(first.statusCode, first.body).toBe(200);
    const seen = meetingDetailSchema.parse(first.json());
    expect([seen.ref, seen.agenda]).toEqual([meeting.ref, []]);

    actAs(principalOf(ORG_A));
    meeting = await run(meeting, 'issue-agenda');
    actAs(principalOf(INVITED));
    const issued = meetingDetailSchema.parse((await get(`${P}/meetings/${meeting.id}`)).json());
    expect(issued.agenda.map((item) => item.titleEn)).toEqual(['Private until issued']);
  });

  it('tells_an_uninvited_company_nothing_at_all', async () => {
    actAs(principalOf(OUTSIDER));
    expect(await listed()).toEqual([]);
    const one = await get(`${P}/meetings/${meeting.id}`);
    const none = await get(`${P}/meetings/${RECORD_ONLY}`);
    expect([one.statusCode, codeOf(one)]).toEqual([none.statusCode, codeOf(none)]);
    expect(one.statusCode).toBe(404);
    const write = await post(`${P}/meetings/${meeting.id}/open`, {}, '"1"');
    expect(write.statusCode).toBe(404);
  });

  it('does_not_let_an_invited_company_change_it', async () => {
    actAs(principalOf(INVITED));
    const response = await post(`${P}/meetings/${meeting.id}/open`, {}, `"${meeting.rowVersion}"`);
    expect(response.statusCode).toBe(403);
  });

  it('lets_a_second_chair_use_the_same_code_and_learn_nothing', async () => {
    actAs(principalOf(SECOND_CHAIR));
    const mine = await createSeries('ISO', { invitees: [{ organisationId: ORG_A }] });
    expect(mine.sequenceNo).toBe(1);
    // The same code and sequence, and still one number for one meeting.
    const parts = (ref: string) => ref.split('-').slice(-3);
    expect(parts(mine.ref).slice(1)).toEqual(parts(meeting.ref).slice(1));
    expect(mine.ref).not.toBe(meeting.ref);
    const again = await post(`${P}/meeting-series`, series('ISO'));
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'CONFLICT']);
  });

  it('refuses_to_remove_a_chair_until_its_records_are_handed_over', async () => {
    const remove = () =>
      postgres.adminPool.query(
        `update participants set status = 'removed' where organisation_id = $1`,
        [SECOND_CHAIR],
      );
    await expect(remove()).rejects.toMatchObject({ code: 'GR015' });
    // What the hand-over will do: another company becomes the originator of each record.
    await postgres.adminPool.query(
      `delete from record_party_grant g using record_party_grant theirs
       where theirs.org_id = $1 and theirs.grant_role = 'originator'
         and g.record_id = theirs.record_id and g.org_id = $2`,
      [SECOND_CHAIR, ORG_A],
    );
    await postgres.adminPool.query(
      `update record_party_grant set org_id = $2 where org_id = $1 and grant_role = 'originator'`,
      [SECOND_CHAIR, ORG_A],
    );
    await expect(remove()).resolves.toMatchObject({ rowCount: 1 });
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
              ref, occurrence_date, slot_date, scheduled_at, created_by, updated_by)
            values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${orgId}, ${m.seriesId}, 99,
              'X', '2099-01-01', '2099-01-01', now(), ${USERS[orgId]}, ${USERS[orgId]})`,
    ],
  ])('refuses_an_invited_company_that_writes_%s_as_its_own', async (_what, statement) => {
    // Past the API: the database alone must keep a meeting's rows with whoever runs it.
    const write = (partyOrgId: string, orgId: string) =>
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, (tx) =>
        tx.execute(statement(orgId, meeting)),
      );
    await expect(write(INVITED, INVITED)).rejects.toMatchObject({ cause: { code: '42501' } });
    // Even who runs it writes no row in another company's name: the foreign key.
    await expect(write(ORG_A, INVITED)).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it('gives_the_calendar_file_to_the_invited_and_nothing_to_others', async () => {
    const url = `${P}/meetings/${meeting.id}/invitation.ics`;
    actAs(principalOf(INVITED));
    const file = await get(url);
    expect([file.statusCode, file.headers['content-type']]).toEqual([
      200,
      'text/calendar; charset=utf-8',
    ]);
    expect(file.body).toContain('SUMMARY:Weekly progress meeting\r\n');
    expect(file.body).toContain('LOCATION:Site office\r\n');
    expect(file.body).not.toContain(meeting.ref);
    expect(file.body).not.toContain('Private until issued');

    actAs(principalOf(OUTSIDER));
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

describe('who runs a meeting is who the database lets write its rows', () => {
  let meeting: MeetingDetailResponse;
  const rollBack = new Error('roll back');

  beforeAll(async () => {
    actAs(principalOf(ORG_A));
    meeting = await createSeries('RUN');
    // The invited company reads the series and the meeting, so only the role of its grant is left
    // to stop it: the clause `grant_role = 'originator'` of each policy.
    await postgres.adminPool.query(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, 'meeting_series', $3, $5, 'addressee', $6),
              ($1, $2, 'meeting', $4, $5, 'addressee', $6)
       on conflict do nothing`,
      [TENANT_A, PROJECT_A1, meeting.seriesId, meeting.id, INVITED, ORG_A],
    );
  });

  /** The rows a statement touches as that company, then undone. */
  async function rowsAs(partyOrgId: string, statement: SQL): Promise<number> {
    let rows = 0;
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, async (tx) => {
        rows = (await tx.execute(statement)).rowCount ?? 0;
        throw rollBack;
      }),
    ).rejects.toBe(rollBack);
    return rows;
  }

  it.each([
    [
      'the series',
      (m: MeetingDetailResponse) =>
        sql`update meeting_series set updated_at = now() where id = ${m.seriesId}`,
    ],
    [
      'a meeting',
      (m: MeetingDetailResponse) => sql`update meetings set updated_at = now() where id = ${m.id}`,
    ],
    [
      'an attendee',
      (m: MeetingDetailResponse) =>
        sql`update meeting_attendees set role_label = 'x' where record_id = ${m.id}`,
    ],
    [
      'an attendee away',
      (m: MeetingDetailResponse) => sql`delete from meeting_attendees where record_id = ${m.id}`,
    ],
    [
      'an invitee of the series away',
      (m: MeetingDetailResponse) =>
        sql`delete from meeting_series_invitees where record_id = ${m.seriesId}`,
    ],
  ])('changes nothing when an addressee updates or removes %s', async (_what, statement) => {
    expect(await rowsAs(ORG_A, statement(meeting))).toBeGreaterThan(0);
    expect(await rowsAs(INVITED, statement(meeting))).toBe(0);
  });

  // The rows name the chair as their owner, so no key stops the insert: only the policy does.
  it.each([
    [
      'a meeting of the series',
      (m: MeetingDetailResponse) =>
        sql`insert into meetings (id, tenant_id, project_id, owner_org_id, series_id, sequence_no,
            ref, occurrence_date, slot_date, scheduled_at, created_by, updated_by)
          values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${ORG_A}, ${m.seriesId}, 77,
            'X-77', '2098-01-01', '2098-01-01', now(), ${USERS[ORG_A]}, ${USERS[ORG_A]})`,
    ],
    [
      'an agenda item',
      (m: MeetingDetailResponse) =>
        sql`insert into agenda_items
            (id, tenant_id, project_id, owner_org_id, seq, title_en, created_by, record_id)
          values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${ORG_A}, 77, 'x',
            ${USERS[ORG_A]}, ${m.id})`,
    ],
    [
      'an agenda draft',
      (m: MeetingDetailResponse) =>
        sql`insert into meeting_agenda_drafts
            (id, tenant_id, project_id, owner_org_id, seq, title_en, created_by, meeting_id)
          values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${ORG_A}, 77, 'x',
            ${USERS[ORG_A]}, ${m.id})`,
    ],
    [
      'an attendee',
      (m: MeetingDetailResponse) =>
        sql`insert into meeting_attendees
            (id, tenant_id, project_id, owner_org_id, record_id, organisation_id)
          values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${ORG_A}, ${m.id}, ${OUTSIDER})`,
    ],
    [
      'an invitee',
      (m: MeetingDetailResponse) =>
        sql`insert into meeting_series_invitees
            (id, tenant_id, project_id, owner_org_id, record_id, organisation_id)
          values (gen_random_uuid(), ${TENANT_A}, ${PROJECT_A1}, ${ORG_A}, ${m.seriesId},
            ${OUTSIDER})`,
    ],
  ])('refuses an addressee that adds %s', async (_what, statement) => {
    expect(await rowsAs(ORG_A, statement(meeting))).toBe(1);
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: INVITED }, (tx) =>
        tx.execute(statement(meeting)),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('shows an addressee no agenda draft', async () => {
    await postgres.adminPool.query(
      `insert into meeting_agenda_drafts
         (id, tenant_id, project_id, owner_org_id, seq, title_en, created_by, meeting_id)
       values (gen_random_uuid(), $1, $2, $3, 88, 'x', $4, $5)`,
      [TENANT_A, PROJECT_A1, ORG_A, USERS[ORG_A], meeting.id],
    );
    const drafts = sql`select 1 from meeting_agenda_drafts where meeting_id = ${meeting.id}`;
    expect(await rowsAs(ORG_A, drafts)).toBeGreaterThan(0);
    expect(await rowsAs(INVITED, drafts)).toBe(0);
  });

  /**
   * The application may not change agenda rows or invitees today, so their updater and remover
   * policies are tried with the right granted for this one transaction, which is rolled back.
   */
  async function rowsWithRight(partyOrgId: string, statement: string, id: string) {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query('grant update, delete on agenda_items to pm_app');
      await client.query('grant update on meeting_series_invitees to pm_app');
      await client.query('set local role pm_app');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
                set_config('app.party_org_id', $3, true)`,
        [TENANT_A, PROJECT_A1, partyOrgId],
      );
      return (await client.query(statement, [id])).rowCount ?? 0;
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  it.each([
    ['changes an agenda item', 'update agenda_items set time_min = 5 where record_id = $1', 'id'],
    ['removes an agenda item', 'delete from agenda_items where record_id = $1', 'id'],
    [
      'changes an invitee of the series',
      `update meeting_series_invitees set role_label = 'x' where record_id = $1`,
      'seriesId',
    ],
  ] as const)('changes nothing when an addressee %s', async (_what, statement, key) => {
    await postgres.adminPool.query(
      `insert into agenda_items
         (id, tenant_id, project_id, owner_org_id, seq, title_en, created_by, record_id)
       values (gen_random_uuid(), $1, $2, $3, 66, 'x', $4, $5) on conflict do nothing`,
      [TENANT_A, PROJECT_A1, ORG_A, USERS[ORG_A], meeting.id],
    );
    expect(await rowsWithRight(ORG_A, statement, meeting[key])).toBeGreaterThan(0);
    expect(await rowsWithRight(INVITED, statement, meeting[key])).toBe(0);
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
    actAs(principalOf(ORG_A));
    meeting = await createSeries('MYM', {
      invitees: [{ organisationId: INVITED, userId: USERS[INVITED] }],
    });
  });

  it('lists_the_meetings_that_name_the_caller_with_only_what_an_invitation_says', async () => {
    // A role without meeting:view, and no permission on the project: the attendee row is enough.
    actAs(principalOf(INVITED, 'qa_qc_engineer'));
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
    expect((await get(`${P}/meetings/${meeting.id}`)).statusCode).toBe(404);
  });

  it('shows_nothing_to_a_colleague_who_is_not_named_or_to_the_same_person_elsewhere', async () => {
    actAs(principalOf(ORG_A));
    expect(await named()).not.toContain(meeting.id);
    actAs({ ...principalOf(OUTSIDER), userId: USERS[INVITED] ?? '' });
    expect(await named()).toEqual([]);
  });

  it.each([
    ['suspended', `update participants set status = 'suspended' where organisation_id = $1`],
  ])('follows_the_seat_of_a_%s_company', async (status, change) => {
    actAs(principalOf(INVITED));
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
    actAs(principalOf(ORG_A));
    const own = await createSeries('DRP', {
      invitees: [{ organisationId: INVITED, userId: USERS[INVITED] }],
    });
    actAs(principalOf(INVITED));
    expect(await named()).toContain(own.id);
    await postgres.adminPool.query(`delete from meeting_attendees where record_id = $1`, [own.id]);
    expect(await named()).not.toContain(own.id);
  });

  it('refuses_an_explicit_deny_a_former_member_and_an_unbounded_period', async () => {
    const base = principalOf(INVITED);
    actAs({
      ...base,
      assignments: base.assignments.map((one) => ({ ...one, deny: ['meeting:view' as const] })),
    });
    expect((await get(`/api/v1/me/meetings?${window()}`)).statusCode).toBe(403);
    actAs(principalOf(INVITED));
    expect((await get('/api/v1/me/meetings?from=2026-01-01&to=2028-01-01')).statusCode).toBe(400);
    actAs({ ...base, userId: USERS[ORG_A] ?? '' });
    expect((await get(`/api/v1/me/meetings?${window()}`)).statusCode).toBe(403);
  });

  // Last: a removed company loses its grants, and coming back does not return them.
  it('follows_the_seat_of_a_removed_company', async () => {
    actAs(principalOf(INVITED));
    expect(await named()).toContain(meeting.id);
    await postgres.adminPool.query(
      `update participants set status = 'removed' where organisation_id = $1`,
      [INVITED],
    );
    expect(await named()).not.toContain(meeting.id);
  });
});
