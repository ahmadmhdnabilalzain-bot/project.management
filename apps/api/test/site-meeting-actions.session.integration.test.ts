import { randomUUID } from 'node:crypto';
import {
  meetingActionDetailSchema,
  meetingActionListSchema,
  type MeetingActionDetailResponse,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  asCompany,
  BASE,
  client,
  colleagueOf,
  consultant,
  contractor,
  deliverNotices,
  drafted,
  fixtureRun,
  holding,
  limitTo,
  note,
  inDays,
  issue,
  meeting,
  setStanding,
  minutesUrl,
  outsider,
  parsed,
  party,
  read,
  task,
  write,
  type Party,
} from './support/minutes-world.js';

/** The life of an action: reported done by one company, checked by another. */
const url = (id: string) => `${BASE}/meeting-actions/${id}`;

/** A held meeting with issued minutes asking the contractor for one thing. */
async function asked(code: string, action: object = {}) {
  const held = await meeting(code);
  const page = await drafted(held.id, [task('Send the method statement', action)]);
  const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
  const found = issued.issued?.items[0]?.action;
  if (!found) throw new Error('The item carries no action.');
  return { held, action: found };
}

const seen = async (who: Party, id: string): Promise<MeetingActionDetailResponse> => {
  const answer = await read(who, url(id));
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionDetailSchema.parse(answer.json());
};

const step = async (who: Party, id: string, path: string, body: object, version?: number) =>
  write(who, 'POST', `${url(id)}/${path}`, body, version ?? (await seen(who, id)).rowVersion);

const taken = async (who: Party, id: string, path: string, body: object = {}) => {
  const answer = await step(who, id, path, body);
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionDetailSchema.parse(answer.json());
};

const myWork = async (who: Party) => {
  const answer = await read(who, '/api/v1/me/work-items?limit=100');
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<{ data: { kind: string; record: { id: string } }[] }>().data;
};
const kindsFor = async (who: Party, id: string) =>
  (await myWork(who)).filter((item) => item.record.id === id).map((item) => item.kind);

/** The dates are fixed at issue; a test that needs the day of the check past moves them. */
const backdate = async (id: string) => {
  await fixtureRun(`update meeting_actions set due_on = $2, check_on = $2 where id = $1`, [
    id,
    inDays(-1),
  ]);
};

/** The companies the ball-in-court widget says an action waits for; none when it is not listed. */
const court = async (who: Party, id: string): Promise<readonly string[] | undefined> => {
  const answer = await read(who, `${BASE}/widgets/W02/data`);
  expect(answer.statusCode, answer.body).toBe(200);
  const { data } = answer.json<{ data: { items: { recordId: string; holders: string[] }[] } }>();
  return data.items.find((item) => item.recordId === id)?.holders;
};
/** Every seat's company is seeded as "Org": these two need names that tell them apart. */
const named = ({ person }: Party, name: string) =>
  fixtureRun(`update organisations set legal_name_en = $2 where id = $1`, [
    person.organisationId,
    name,
  ]);

describe('an action of a meeting', () => {
  it('goes_to_the_company_asked_and_comes_back_to_the_company_that_checks', async () => {
    const { action } = await asked('CYC');
    expect((await seen(contractor, action.id)).actions).toEqual(['reportDone']);
    expect((await seen(consultant, action.id)).actions).toEqual(['accept', 'check']);
    expect((await seen(client, action.id)).actions).toEqual([]);
    expect(await kindsFor(contractor, action.id)).toEqual(['actionDo']);
    expect(await kindsFor(consultant, action.id)).toEqual([]);

    const done = await taken(contractor, action.id, 'report-done', { note: 'Sent today' });
    expect(done.status).toBe('reported_done');
    expect(await kindsFor(contractor, action.id)).toEqual([]);
    expect(await kindsFor(consultant, action.id)).toEqual(['actionCheck']);

    const back = await taken(consultant, action.id, 'send-back', { note: 'Page 3 is missing' });
    expect(back.status).toBe('sent_back');
    expect(await kindsFor(contractor, action.id)).toEqual(['actionDo']);

    await taken(contractor, action.id, 'report-done', { note: 'Page 3 added' });
    const closed = await taken(consultant, action.id, 'accept');
    expect(closed).toMatchObject({ status: 'accepted', actions: [], ref: action.ref });
    expect(closed.history.map((entry) => entry.kind)).toEqual([
      'reported_done',
      'sent_back',
      'reported_done',
      'accepted',
    ]);
    expect(await kindsFor(contractor, action.id)).toEqual([]);
    expect(await kindsFor(consultant, action.id)).toEqual([]);
  });

  it('is_in_the_court_of_the_company_asked_until_reported_then_of_the_checker', async () => {
    const { action } = await asked('BIC');
    await named(contractor, 'Gulf Build');
    await named(consultant, 'Gulf Design');
    // The client only reads, and was given the action as a company that attends.
    for (const who of [contractor, consultant, client]) {
      expect(await court(who, action.id)).toEqual(['Gulf Build']);
    }
    expect(await court(outsider, action.id)).toBeUndefined();

    await taken(contractor, action.id, 'report-done', { note: 'Sent today' });
    for (const who of [contractor, consultant, client]) {
      expect(await court(who, action.id)).toEqual(['Gulf Design']);
    }

    await taken(consultant, action.id, 'accept');
    expect(await court(contractor, action.id)).toBeUndefined();
  });

  it('refuses_the_wrong_company_and_does_not_exist_for_one_that_was_not_given_it', async () => {
    const { action } = await asked('WHO');
    const version = action.rowVersion;
    for (const [who, path, status] of [
      [consultant, 'report-done', 403],
      [client, 'report-done', 403],
      [contractor, 'accept', 403],
      [contractor, 'send-back', 403],
      [contractor, 'flag', 403],
      [outsider, 'accept', 404],
    ] as const) {
      const answer = await step(who, action.id, path, { note: 'No' }, version);
      expect(answer.statusCode, `${path}: ${answer.body}`).toBe(status);
    }
    expect((await read(outsider, url(action.id))).statusCode).toBe(404);
  });

  it('refuses_a_step_out_of_turn_a_stale_version_and_an_amount', async () => {
    const { action } = await asked('BAD');
    const early = await step(consultant, action.id, 'send-back', { note: 'Why' });
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'ACTION_STATE_INVALID' });
    const money = await step(contractor, action.id, 'report-done', { note: 'Paid AED 5,000' });
    expect(money.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    const stale = await step(contractor, action.id, 'report-done', { note: 'Done' }, 99);
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('is_overdue_for_both_once_the_day_has_passed_and_is_flagged_once', async () => {
    const { action } = await asked('LATE');
    const before = await step(consultant, action.id, 'flag', {});
    expect(before.statusCode, before.body).toBe(422);

    await backdate(action.id);
    for (const who of [contractor, consultant]) {
      expect((await seen(who, action.id)).overdue).toBe(true);
    }
    expect(await kindsFor(consultant, action.id)).toEqual(['actionCheck']);
    const flagged = await taken(consultant, action.id, 'flag', { note: 'Not on site' });
    expect(flagged).toMatchObject({ flagged: true, status: 'open', actions: ['accept', 'check'] });
    const again = await step(consultant, action.id, 'flag', {});
    expect(again.statusCode, again.body).toBe(422);
  });

  it('tells_the_person_asked_of_a_flag_once', async () => {
    const { action } = await asked('TOLD', { userId: contractor.person.userId });
    await backdate(action.id);
    await taken(consultant, action.id, 'flag', {});
    await deliverNotices();
    await deliverNotices();

    const notices = async (who: Party) => {
      const answer = await read(who, '/api/v1/me/notifications?limit=100');
      expect(answer.statusCode, answer.body).toBe(200);
      const { data } = answer.json<{ data: { title: string; record: { id: string } }[] }>();
      return data.filter((notice) => notice.record.id === action.id).length;
    };
    expect(await notices(contractor)).toBe(1);
    expect(await notices(consultant)).toBe(0);
    expect(await notices(client)).toBe(0);
  });

  it('takes_a_file_from_the_company_asked_only_while_the_action_is_with_it', async () => {
    const { action } = await asked('FILE');
    const add = (who: Party) =>
      write(who, 'POST', `${BASE}/attachments`, {
        recordType: 'meeting_action',
        recordId: action.id,
        filename: 'method-statement.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1000,
      });
    const own = await add(contractor);
    expect(own.statusCode, own.body).toBe(201);
    for (const who of [consultant, client, outsider]) {
      const refused = await add(who);
      expect([403, 404, 422], refused.body).toContain(refused.statusCode);
    }
    await taken(contractor, action.id, 'report-done', { note: 'Attached' });
    const late = await add(contractor);
    expect(late.json()).toMatchObject({ code: 'ATTACHMENT_RECORD_CLOSED' });
  });

  it('carries_to_the_next_meeting_of_its_series_under_the_same_number', async () => {
    const { held, action } = await asked('CARRY');
    const first = parsed(await read(consultant, minutesUrl(held.id)));
    expect(first.carriedActions).toEqual([]);
    const next = await read(consultant, `${BASE}/meetings?limit=200`);
    const items = next.json<{ items: { id: string; seriesId: string }[] }>().items;
    const following = items.find((m) => m.seriesId === held.seriesId && m.id !== held.id);
    if (!following) throw new Error('The series has no next meeting.');

    const page = parsed(await read(contractor, minutesUrl(following.id)));
    expect(page.carriedActions.map((carried) => carried.ref)).toEqual([action.ref]);

    await taken(consultant, action.id, 'accept');
    const after = parsed(await read(contractor, minutesUrl(following.id)));
    expect(after.carriedActions).toEqual([]);
  });

  it('lists_only_what_the_company_was_given', async () => {
    const { held, action } = await asked('LIST', {});
    const list = async (who: Party) => {
      const answer = await read(who, `${BASE}/meeting-actions?seriesId=${held.seriesId}&open=true`);
      expect(answer.statusCode, answer.body).toBe(200);
      return meetingActionListSchema.parse(answer.json()).items.map((item) => item.id);
    };
    expect(await list(contractor)).toEqual([action.id]);
    expect(await list(client)).toEqual([action.id]);
    expect(await list(outsider)).toEqual([]);
  });

  it('is_changed_by_its_companies_only_also_in_the_database', async () => {
    const { action } = await asked('DBW');
    const update = `update meeting_actions set status = 'accepted' where id = '${action.id}' returning id`;
    expect(await asCompany(client, update)).toEqual([]);
    expect(await asCompany(outsider, update)).toEqual([]);
    const forged = `insert into meeting_action_events (id, tenant_id, project_id, owner_org_id, action_id, kind, by_org_id, by_user_id)
      select '${randomUUID()}', tenant_id, project_id, owner_org_id, id, 'accepted', check_org_id, created_by
      from meeting_actions where id = '${action.id}'`;
    await expect(asCompany(contractor, forged)).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });
});

const noticesOf = async (who: Party, id: string) => {
  const answer = await read(who, '/api/v1/me/notifications?limit=100');
  expect(answer.statusCode, answer.body).toBe(200);
  const { data } = answer.json<{ data: { title: string; record: { id: string } }[] }>();
  return data.filter((notice) => notice.record.id === id).map((notice) => notice.title);
};

const addFile = (who: Party, id: string) =>
  write(who, 'POST', `${BASE}/attachments`, {
    recordType: 'meeting_action',
    recordId: id,
    filename: 'evidence.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1000,
  });
const filesOf = async (who: Party, id: string) =>
  (await read(who, `${BASE}/attachments?recordType=meeting_action&recordId=${id}`)).statusCode;

/** A contractor with a manager, an engineer held to one trade, and a second of each. */
const contractorTeam = async () => {
  const manager = await party('main_contractor', 'project_manager');
  const engineer = await colleagueOf(manager, 'site_engineer');
  await limitTo(engineer, 'site_engineer', 'MEP');
  return { manager, engineer };
};

const askedOf = async (code: string, who: Party, action: object = {}) => {
  const held = await meeting(code, { alsoInvite: [who] });
  const page = await drafted(held.id, [
    task('Send the shop drawing', { organisationId: who.person.organisationId, ...action }),
  ]);
  const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
  const found = issued.issued?.items[0]?.action;
  if (!found) throw new Error('The item carries no action.');
  return found;
};

describe('the evidence of an action', () => {
  it('is_added_and_read_by_people_held_to_a_trade', async () => {
    const { manager, engineer } = await contractorTeam();
    const checker = await colleagueOf(consultant, 'resident_engineer');
    await limitTo(checker, 'resident_engineer', 'STR');
    const action = await askedOf('TRADE', manager);

    const added = await addFile(engineer, action.id);
    expect(added.statusCode, added.body).toBe(201);
    expect(await filesOf(engineer, action.id)).toBe(200);
    expect(await filesOf(checker, action.id)).toBe(200);
  });

  it('is_not_reached_by_a_company_that_may_not_read_the_meeting', async () => {
    const held = await meeting('SEALED');
    const page = await drafted(held.id, [
      { ...task('Send it'), visibility: 'restricted' },
      note('For everybody'),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    const id = issued.issued?.items[0]?.action?.id ?? '';
    const held2 = await colleagueOf(client, 'developer_representative');

    for (const who of [client, held2, outsider]) {
      expect(await filesOf(who, id)).toBe(404);
      expect([403, 404, 422]).toContain((await addFile(who, id)).statusCode);
    }
    expect(await filesOf(contractor, id)).toBe(200);
  });

  it('is_added_to_a_named_action_by_who_may_report_it_only', async () => {
    const { manager, engineer } = await contractorTeam();
    const action = await askedOf('NAMED', manager, { userId: manager.person.userId });

    expect((await step(engineer, action.id, 'report-done', { note: 'Done' })).statusCode).toBe(403);
    const refused = await addFile(engineer, action.id);
    expect(refused.statusCode, refused.body).toBe(422);
    expect((await addFile(manager, action.id)).statusCode).toBe(201);
  });
});

describe('the notices of an action', () => {
  const late = async (code: string, who: Party, action: object = {}) => {
    const found = await askedOf(code, who, action);
    await backdate(found.id);
    return found;
  };

  it('tell_of_a_flag_only_who_may_report_and_of_a_named_action_the_named_person', async () => {
    const { manager, engineer } = await contractorTeam();
    const reader = await colleagueOf(manager, 'planner');
    const open = await late('OPEN', manager);
    const named = await late('MINE', manager, { userId: manager.person.userId });
    await taken(consultant, open.id, 'flag');
    await taken(consultant, named.id, 'flag');
    await deliverNotices();

    expect(await noticesOf(manager, open.id)).toHaveLength(1);
    expect(await noticesOf(engineer, open.id)).toHaveLength(1);
    expect(await noticesOf(reader, open.id)).toEqual([]);
    expect(await noticesOf(manager, named.id)).toHaveLength(1);
    expect(await noticesOf(engineer, named.id)).toEqual([]);
  });

  it('do_not_tell_of_a_flag_that_a_report_has_since_answered', async () => {
    const { manager } = await contractorTeam();
    const action = await late('STALE', manager);
    await taken(consultant, action.id, 'flag');
    const done = await taken(manager, action.id, 'report-done', { note: 'Done now' });
    await deliverNotices();

    expect(done.flagged).toBe(false);
    expect(await noticesOf(manager, action.id)).toEqual([]);
    // A new round: it may be flagged again once it comes back.
    const back = await taken(consultant, action.id, 'send-back', { note: 'Not complete' });
    expect(back.actions).toContain('flag');
  });

  it('go_to_who_answers_for_the_company_when_the_named_person_has_left', async () => {
    const { manager, engineer } = await contractorTeam();
    const action = await late('GONE', manager, { userId: manager.person.userId });
    const successor = await colleagueOf(manager, 'project_manager');
    await fixtureRun(`update project_members set deleted_at = now() where user_id = $1`, [
      manager.person.userId,
    ]);
    await taken(consultant, action.id, 'flag');
    await deliverNotices();

    expect(await noticesOf(successor, action.id)).toHaveLength(1);
    expect(await noticesOf(engineer, action.id)).toEqual([]);
  });

  it('tell_the_named_person_or_the_manager_that_it_was_sent_back', async () => {
    const { manager, engineer } = await contractorTeam();
    const named = await askedOf('BACKN', manager, { userId: manager.person.userId });
    const open = await askedOf('BACKO', manager);
    const other = await colleagueOf(manager, 'project_manager');
    for (const action of [named, open]) {
      await taken(manager, action.id, 'report-done', { note: 'Done' });
      await deliverNotices();
      // Reporting done stays in My Work: nobody is notified of it.
      expect(await noticesOf(manager, action.id)).toEqual([]);
      expect(await noticesOf(consultant, action.id)).toEqual([]);
      await taken(consultant, action.id, 'send-back', { note: 'Page 2 is missing' });
    }
    await deliverNotices();

    expect(await noticesOf(manager, named.id)).toHaveLength(1);
    expect(await noticesOf(other, named.id)).toEqual([]);
    expect(await noticesOf(other, open.id)).toHaveLength(1);
    expect(await noticesOf(engineer, open.id)).toEqual([]);
  });
});

describe('a company that asks itself', () => {
  const own = async (code: string) => {
    const held = await meeting(code);
    const page = await drafted(held.id, [
      task('Issue the sketch', { organisationId: consultant.person.organisationId }),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    return issued.issued?.items[0]?.action?.id ?? '';
  };

  it('sees_it_once_in_my_work', async () => {
    const id = await own('SELFW');
    await backdate(id);

    expect(await kindsFor(consultant, id)).toEqual(['actionDo']);
  });

  it('has_a_colleague_accept_what_one_person_reported', async () => {
    const id = await own('TWOS');
    const second = await colleagueOf(consultant, 'resident_engineer');
    await taken(consultant, id, 'report-done', { note: 'Issued' });

    expect((await seen(consultant, id)).actions).not.toContain('accept');
    const refused = await step(consultant, id, 'accept', {});
    expect(refused.statusCode, refused.body).toBe(422);
    expect(await kindsFor(consultant, id)).toEqual([]);
    expect(await kindsFor(second, id)).toEqual(['actionCheck']);
    const closed = await taken(second, id, 'accept');
    expect(closed.history.at(-1)).toMatchObject({ kind: 'accepted', selfChecked: false });
  });

  it('does_not_let_one_person_report_send_back_and_then_accept', async () => {
    const id = await own('ROUND');
    const second = await colleagueOf(consultant, 'resident_engineer');
    await taken(consultant, id, 'report-done', { note: 'Issued' });
    await taken(consultant, id, 'send-back', { note: 'Again' });

    expect((await seen(consultant, id)).actions).not.toContain('accept');
    expect((await step(consultant, id, 'accept', {})).statusCode).toBe(422);
    // A second person was not the one who reported it: they may.
    expect((await seen(second, id)).actions).toContain('accept');
  });

  it('asks_for_a_report_before_a_company_with_two_people_accepts_its_own_work', async () => {
    const id = await own('BARE');
    const second = await colleagueOf(consultant, 'resident_engineer');

    for (const who of [consultant, second]) {
      expect((await seen(who, id)).actions).not.toContain('accept');
      expect((await step(who, id, 'accept', {})).statusCode).toBe(422);
    }
    await taken(second, id, 'report-done', { note: 'Issued' });
    const closed = await taken(consultant, id, 'accept');
    expect(closed.history.at(-1)).toMatchObject({ kind: 'accepted', selfChecked: false });
  });

  it('writes_it_as_self_checked_when_nobody_else_may_accept', async () => {
    const id = await own('ONE');
    // The chair is now the only person of the company who may accept.
    await fixtureRun(
      `update project_members set deleted_at = now() where participant_id = $1 and user_id <> $2`,
      [consultant.person.participantId, consultant.person.userId],
    );
    await taken(consultant, id, 'report-done', { note: 'Issued' });
    const closed = await taken(consultant, id, 'accept');

    expect(closed.history.map((entry) => entry.selfChecked)).toEqual([false, true]);
  });

  it.each([
    ['whose role cannot accept', 'consultant_document_controller', null],
    [
      'whose seat was removed',
      'resident_engineer',
      `update project_members set deleted_at = now() where participant_id = $1 and user_id <> $2`,
    ],
  ])('does_not_wait_for_a_colleague_%s', async (_, role, removal) => {
    const id = await own(role === 'resident_engineer' ? 'NOSEAT' : 'CLERK');
    await fixtureRun(
      `update project_members set deleted_at = now() where participant_id = $1 and user_id <> $2`,
      [consultant.person.participantId, consultant.person.userId],
    );
    await colleagueOf(consultant, role);
    if (removal !== null) {
      await fixtureRun(removal, [consultant.person.participantId, consultant.person.userId]);
    }
    await taken(consultant, id, 'report-done', { note: 'Issued' });

    expect((await seen(consultant, id)).actions).toContain('accept');
    const closed = await taken(consultant, id, 'accept');
    expect(closed.history.at(-1)).toMatchObject({ kind: 'accepted', selfChecked: true });
  });
});

describe('a colleague who cannot sign in', () => {
  it('is_not_waited_for_when_a_company_checks_its_own_work', async () => {
    const held = await meeting('NEVER');
    const page = await drafted(held.id, [
      task('Issue the sketch', { organisationId: consultant.person.organisationId }),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    const id = issued.issued?.items[0]?.action?.id ?? '';
    await colleagueOf(consultant, 'resident_engineer');
    await fixtureRun(
      `update users set identity_id = null where id in
         (select user_id from project_members where participant_id = $1 and user_id <> $2)`,
      [consultant.person.participantId, consultant.person.userId],
    );
    await taken(consultant, id, 'report-done', { note: 'Issued' });
    const closed = await taken(consultant, id, 'accept');

    expect(closed.history.at(-1)).toMatchObject({ kind: 'accepted', selfChecked: true });
  });
});

describe('the notice of a step', () => {
  it('is_not_given_to_the_person_who_took_it', async () => {
    const held = await meeting('ACTOR');
    const page = await drafted(held.id, [
      task('Issue the sketch', { organisationId: consultant.person.organisationId }),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    const id = issued.issued?.items[0]?.action?.id ?? '';
    const second = await colleagueOf(consultant, 'resident_engineer');
    await backdate(id);
    await taken(consultant, id, 'flag');
    await deliverNotices();

    const notices = async (who: Party) => {
      const answer = await read(who, '/api/v1/me/notifications?limit=100');
      expect(answer.statusCode, answer.body).toBe(200);
      const { data } = answer.json<{ data: { record: { id: string } }[] }>();
      return data.filter((notice) => notice.record.id === id).length;
    };
    expect(await notices(second)).toBe(1);
    expect(await notices(consultant)).toBe(0);
  });
});

describe('the steps of an action', () => {
  it('are_refused_to_a_suspended_company', async () => {
    const { manager } = await contractorTeam();
    const action = await askedOf('STOPD', manager);
    await setStanding(manager, 'suspended');

    const answer = await step(manager, action.id, 'report-done', { note: 'Done' });
    expect(answer.statusCode, answer.body).toBe(403);
    expect((await seen(manager, action.id)).actions).toEqual([]);
  });

  it('are_taken_one_at_a_time_when_two_people_act_at_once', async () => {
    const { manager } = await contractorTeam();
    const action = await askedOf('RACEA', manager);
    const { running, waiting } = await holding(
      `select 1 from meeting_actions where id = $1 for update`,
      [action.id],
      async (waiters) => {
        const running = step(
          manager,
          action.id,
          'report-done',
          { note: 'Done' },
          action.rowVersion,
        );
        await waiters(1);
        const waiting = step(consultant, action.id, 'accept', {}, action.rowVersion);
        await waiters(2);
        return { running, waiting };
      },
    );

    expect((await running).statusCode).toBe(200);
    expect((await waiting).statusCode).toBe(409);
    expect((await seen(manager, action.id)).status).toBe('reported_done');
  });
});
