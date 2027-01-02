import { meetingActionDetailSchema, meetingActionListSchema } from '@pm/contracts';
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
  inDays,
  issue,
  meeting,
  outsider,
  parsed,
  read,
  task,
  write,
  type Party,
} from './support/minutes-world.js';

/** The checks of an action (M23-7a): each time the checker looked, and what follows from it. */
const url = (id: string) => `${BASE}/meeting-actions/${id}`;

async function asked(code: string, action: object = {}) {
  const held = await meeting(code);
  const page = await drafted(held.id, [task('Send the method statement', action)]);
  const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
  const found = issued.issued?.items[0]?.action;
  if (!found) throw new Error('The item carries no action.');
  return { held, action: found };
}

const seen = async (who: Party, id: string) => {
  const answer = await read(who, url(id));
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionDetailSchema.parse(answer.json());
};

const check = async (who: Party, id: string, body: object, version?: number) =>
  write(who, 'POST', `${url(id)}/checks`, body, version ?? (await seen(who, id)).rowVersion);

const checked = async (who: Party, id: string, body: object) => {
  const answer = await check(who, id, body);
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionDetailSchema.parse(answer.json());
};

const reportDone = async (id: string) => {
  const version = (await seen(contractor, id)).rowVersion;
  const answer = await write(
    contractor,
    'POST',
    `${url(id)}/report-done`,
    { note: 'Sent' },
    version,
  );
  expect(answer.statusCode, answer.body).toBe(200);
};

const noticesOf = async (who: Party, id: string) => {
  const answer = await read(who, '/api/v1/me/notifications?limit=100');
  expect(answer.statusCode, answer.body).toBe(200);
  const { data } = answer.json<{ data: { record: { id: string } }[] }>();
  return data.filter((notice) => notice.record.id === id).length;
};

const listed = async (who: Party, query: string) => {
  const answer = await read(who, `${BASE}/meeting-actions?limit=100&${query}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionListSchema.parse(answer.json()).items.map((item) => item.id);
};

describe('a recorded check', () => {
  it('flags_what_is_not_done_keeps_it_open_and_names_the_next_day', async () => {
    const { held, action } = await asked('CHKN');
    const after = await checked(consultant, action.id, {
      result: 'partly',
      note: 'Only the drawing is in',
      nextCheckOn: inDays(30),
      meetingId: held.id,
    });

    expect(after).toMatchObject({ status: 'open', flagged: true, checkOn: inDays(30) });
    expect(after.checks).toMatchObject([
      {
        result: 'partly',
        note: 'Only the drawing is in',
        nextCheckOn: inDays(30),
        meetingId: held.id,
      },
    ]);
    expect(after.history.map((entry) => entry.kind)).toEqual(['flagged']);
    // The company asked reads the same check, and is told once however often it is repeated.
    expect((await seen(contractor, action.id)).checks).toEqual(after.checks);
    await checked(consultant, action.id, { result: 'not_done', note: 'Still nothing' });
    await deliverNotices();
    expect(await noticesOf(contractor, action.id)).toBe(1);
  });

  it('closes_an_open_action_as_done_only_with_a_note', async () => {
    const { action } = await asked('CHKD');
    const silent = await check(consultant, action.id, { result: 'done' });
    expect(silent.statusCode, silent.body).toBe(422);

    const closed = await checked(consultant, action.id, { result: 'done', note: 'Seen on site' });
    expect(closed).toMatchObject({ status: 'accepted', flagged: false, actions: [] });
    expect(closed.history.map((entry) => entry.kind)).toEqual(['accepted']);
    const again = await check(consultant, action.id, { result: 'done', note: 'Twice' });
    expect(again.statusCode, again.body).toBe(422);
  });

  it('accepts_or_returns_what_was_reported_done', async () => {
    const { action } = await asked('CHKR');
    await reportDone(action.id);
    const silent = await check(consultant, action.id, { result: 'not_done' });
    expect(silent.statusCode, silent.body).toBe(422);

    const back = await checked(consultant, action.id, { result: 'not_done', note: 'Page 3' });
    expect(back).toMatchObject({ status: 'sent_back', flagged: true });
    await deliverNotices();
    expect(await noticesOf(contractor, action.id)).toBe(1);

    await reportDone(action.id);
    const closed = await checked(consultant, action.id, { result: 'done' });
    expect(closed).toMatchObject({ status: 'accepted', flagged: false });
    expect(closed.checks.map((entry) => entry.result)).toEqual(['not_done', 'done']);
  });

  it('refuses_a_next_day_that_is_past_or_comes_with_done_and_a_meeting_that_is_not_there', async () => {
    const { action } = await asked('CHKB');
    const before = await seen(consultant, action.id);
    for (const [body, code] of [
      [{ result: 'partly', note: 'x', nextCheckOn: inDays(-1) }, 'ACTION_STATE_INVALID'],
      [{ result: 'done', note: 'x', nextCheckOn: inDays(30) }, 'VALIDATION_FAILED'],
      [{ result: 'partly', note: 'x', meetingId: action.id }, 'REFERENCE_INVALID'],
      [{ result: 'partly', note: 'Paid AED 5,000' }, 'MONEY_IN_TEXT'],
    ] as const) {
      const answer = await check(consultant, action.id, body);
      expect(answer.json<{ code: string }>().code, answer.body).toBe(code);
    }
    expect((await seen(consultant, action.id)).rowVersion).toBe(before.rowVersion);
    const stale = await check(consultant, action.id, { result: 'partly', note: 'x' }, 99);
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it('refuses_a_next_day_before_the_day_the_action_is_due', async () => {
    const { action } = await asked('EARLY', { dueOn: inDays(5), checkOn: inDays(5) });

    const answer = await check(consultant, action.id, {
      result: 'partly',
      note: 'x',
      nextCheckOn: inDays(2),
    });

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({ code: 'ACTION_STATE_INVALID' });
  });

  it('is_refused_on_a_cancelled_action', async () => {
    const { action } = await asked('VOID');
    await fixtureRun(`update meeting_actions set status = 'cancelled' where id = $1`, [action.id]);

    const answer = await check(consultant, action.id, { result: 'done', note: 'x' });

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({ code: 'ACTION_STATE_INVALID' });
  });

  it('is_recorded_by_the_checking_company_only_also_in_the_database', async () => {
    const { action } = await asked('CHKW');
    const version = action.rowVersion;
    for (const [who, status] of [
      [contractor, 403],
      [client, 403],
      [outsider, 404],
    ] as const) {
      const answer = await check(who, action.id, { result: 'done', note: 'No' }, version);
      expect(answer.statusCode, answer.body).toBe(status);
    }
    const forged = (org: string) => `insert into action_checks
      (id, tenant_id, project_id, owner_org_id, action_id, check_date, result, by_org_id, by_user_id)
      select gen_random_uuid(), tenant_id, project_id, owner_org_id, id, current_date, 'done', ${org}, created_by
      from meeting_actions where id = '${action.id}'`;
    for (const org of ['check_org_id', 'assignee_org_id']) {
      await expect(asCompany(contractor, forged(org))).rejects.toMatchObject({
        cause: { code: '42501' },
      });
    }
    await checked(consultant, action.id, { result: 'partly', note: 'Half' });
    await expect(
      asCompany(consultant, `update action_checks set result = 'done' returning id`),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('a flagged action that is then accepted', () => {
  it('is_no_longer_shown_or_listed_as_flagged', async () => {
    const { held, action } = await asked('CHKF');
    await checked(consultant, action.id, { result: 'not_done', note: 'Nothing' });
    const version = (await seen(consultant, action.id)).rowVersion;
    const accepted = await write(consultant, 'POST', `${url(action.id)}/accept`, {}, version);
    expect(accepted.statusCode, accepted.body).toBe(200);

    expect((await seen(consultant, action.id)).flagged).toBe(false);
    const series = `seriesId=${held.seriesId}`;
    expect(await listed(consultant, `${series}&flagged=true`)).toEqual([]);
    expect(await listed(consultant, `${series}&flagged=false`)).toEqual([action.id]);
  });
});

describe('a company that checks its own action', () => {
  it('does_not_let_one_person_report_and_then_record_it_done', async () => {
    const held = await meeting('CHKS');
    const page = await drafted(held.id, [
      task('Issue the sketch', { organisationId: consultant.person.organisationId }),
    ]);
    const issued = parsed(await issue(consultant, held.id, page.draft?.rowVersion ?? 0));
    const id = issued.issued?.items[0]?.action?.id ?? '';
    const second = await colleagueOf(consultant, 'resident_engineer');
    const version = (await seen(consultant, id)).rowVersion;
    const reported = await write(
      consultant,
      'POST',
      `${url(id)}/report-done`,
      { note: 'Done' },
      version,
    );
    expect(reported.statusCode, reported.body).toBe(200);

    const own = await check(consultant, id, { result: 'done' });
    expect(own.statusCode, own.body).toBe(422);
    expect((await checked(second, id, { result: 'done' })).status).toBe('accepted');
  });
});

describe('the ball in court', () => {
  it('names_the_company_asked_until_it_reports_done_then_the_checking_company', async () => {
    const holders = async (who: Party, id: string) => {
      const answer = await read(who, `${BASE}/widgets/W02/data`);
      expect(answer.statusCode, answer.body).toBe(200);
      const widget = answer.json<{
        data: { items: { recordId: string; holders: string[] }[] };
      }>();
      return widget.data.items.find((item) => item.recordId === id)?.holders;
    };
    // The fixtures give every company one name; the widget names holders.
    for (const [party, name] of [
      [consultant, 'The consultant'],
      [contractor, 'The contractor'],
    ] as const) {
      await fixtureRun(`update organisations set legal_name_en = $2 where id = $1`, [
        party.person.organisationId,
        name,
      ]);
    }
    // Due before every other action of this file, so that it stays on the short list of the widget.
    const { action } = await asked('BALL', { dueOn: inDays(1), checkOn: inDays(1) });
    await expect(holders(consultant, action.id)).resolves.toEqual(['The contractor']);
    await expect(holders(contractor, action.id)).resolves.toEqual(['The contractor']);
    await expect(holders(outsider, action.id)).resolves.toBeUndefined();
    await reportDone(action.id);

    await expect(holders(contractor, action.id)).resolves.toEqual(['The consultant']);
  });
});

describe('a named checker', () => {
  /** Whether the action is in the person's My Work. */
  const waiting = async (who: Party, id: string) => {
    const answer = await read(who, '/api/v1/me/work-items?limit=100');
    expect(answer.statusCode, answer.body).toBe(200);
    const { data } = answer.json<{ data: { record: { id: string } }[] }>();
    return data.some((item) => item.record.id === id);
  };
  it('is_whoever_issues_unless_a_person_is_named_and_alone_finds_it_in_my_work', async () => {
    const second = await colleagueOf(consultant, 'resident_engineer');
    const { action } = await asked('NAMD');
    const { action: theirs } = await asked('NAMS', { checkerUserId: second.person.userId });
    await reportDone(action.id);
    await reportDone(theirs.id);

    expect((await seen(consultant, action.id)).checker?.userId).toBe(consultant.person.userId);
    expect((await seen(consultant, theirs.id)).checker?.userId).toBe(second.person.userId);
    expect(await waiting(consultant, action.id)).toBe(true);
    expect(await waiting(second, action.id)).toBe(false);
    expect(await waiting(second, theirs.id)).toBe(true);
    expect(await waiting(consultant, theirs.id)).toBe(false);
    // Somebody who left is not waited for: the work returns to their colleagues.
    await fixtureRun(`update project_members set deleted_at = now() where user_id = $1`, [
      second.person.userId,
    ]);
    expect(await waiting(consultant, theirs.id)).toBe(true);
  });

  it('is_no_longer_waited_for_alone_once_their_role_may_not_close_actions', async () => {
    const second = await colleagueOf(consultant, 'resident_engineer');
    const { action } = await asked('NAMR', { checkerUserId: second.person.userId });
    await reportDone(action.id);
    expect(await waiting(consultant, action.id)).toBe(false);

    await fixtureRun(
      `update project_member_roles set role_key = 'site_engineer' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [second.person.userId],
    );
    expect(await waiting(consultant, action.id)).toBe(true);
  });

  it('must_be_a_person_of_the_checking_company_who_may_check', async () => {
    const held = await meeting('NAMX');
    const page = await drafted(held.id, [
      task('Send it', { checkerUserId: contractor.person.userId }),
    ]);
    const refused = await issue(consultant, held.id, page.draft?.rowVersion ?? 0);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'ACTION_OWNER_INVALID' });
  });
});

describe('the list of actions', () => {
  it('filters_by_side_flag_day_of_the_check_and_checker', async () => {
    const { held, action } = await asked('FILT');
    const { action: other } = await asked('FILU');
    await fixtureRun(`update meeting_actions set due_on = $2, check_on = $2 where id = $1`, [
      other.id,
      inDays(-3),
    ]);
    await checked(consultant, action.id, { result: 'not_done', note: 'Nothing' });
    const series = `seriesId=${held.seriesId}`;

    expect(await listed(consultant, `${series}&flagged=true`)).toEqual([action.id]);
    expect(await listed(consultant, `${series}&flagged=false`)).toEqual([]);
    expect(await listed(consultant, `checkDueBefore=${inDays(-2)}`)).toContain(other.id);
    expect(await listed(consultant, `checkDueBefore=${inDays(-3)}`)).not.toContain(other.id);
    expect(await listed(consultant, `${series}&side=check`)).toEqual([action.id]);
    expect(await listed(consultant, `${series}&side=do`)).toEqual([]);
    expect(await listed(contractor, `${series}&side=do`)).toEqual([action.id]);
    expect(await listed(consultant, `${series}&checkerUserId=${consultant.person.userId}`)).toEqual(
      [action.id],
    );
    expect(await listed(consultant, `${series}&checkerUserId=${contractor.person.userId}`)).toEqual(
      [],
    );
  });
});
