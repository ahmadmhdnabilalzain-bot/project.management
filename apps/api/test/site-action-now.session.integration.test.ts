/**
 * "Assign now" (design decision D-4): an action of the running meeting is live at once, and the
 * issued minutes confirm it, change it or cancel it. Never a second action for one line.
 */
import { randomUUID } from 'node:crypto';
import {
  type MeetingDetailResponse,
  type MeetingMinutesResponse,
  meetingActionDetailSchema,
  meetingActionListSchema,
  meetingDetailSchema,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { chainLockKey } from '../src/platform/audit/audit-writer.js';
import {
  asCompany,
  BASE,
  client,
  colleagueOf,
  consultant,
  contractor,
  deliverNotices,
  fixtureRun,
  holding,
  inDays,
  issue,
  meeting,
  minutesUrl,
  outsider,
  parsed,
  type Party,
  read,
  TENANT,
  write,
} from './support/minutes-world.js';

const assignUrl = (meetingId: string) => `${minutesUrl(meetingId)}/draft/actions`;

const line = (textEn: string, action: object = {}) => ({
  textEn,
  action: { organisationId: contractor.person.organisationId, dueOn: inDays(3), ...action },
});

/** A meeting of the consultant that is open, with everybody recorded present. */
async function running(code: string) {
  return opened(await meeting(code, { close: false }));
}

/** The next meeting of the same series: both draw their actions from one counter. */
async function theOneAfter(meetingId: string) {
  const { rows } = await fixtureRun(
    `select next.id from meetings held join meetings next on next.series_id = held.series_id
      where held.id = $1 and next.scheduled_at > held.scheduled_at
      order by next.scheduled_at limit 1`,
    [meetingId],
  );
  const url = `${BASE}/meetings/${(rows[0] as { id: string }).id}`;
  return opened(meetingDetailSchema.parse((await read(consultant, url)).json()));
}

async function opened(meetingRead: MeetingDetailResponse) {
  let found = meetingRead;
  const url = `${BASE}/meetings/${found.id}`;
  const post = async (method: 'POST' | 'PUT', path: string, body: object) => {
    const answer = await write(consultant, method, `${url}${path}`, body, found.rowVersion);
    expect([200, 201], answer.body).toContain(answer.statusCode);
    found = meetingDetailSchema.parse(answer.json());
  };
  await post('POST', '/agenda-items', { titleEn: 'Progress' });
  await post('POST', '/issue-agenda', {});
  await post('POST', '/open', {});
  await post('PUT', '/attendance', {
    entries: found.attendees.map((one) => ({ attendeeId: one.id, attendance: 'present' })),
  });
  const close = () => post('POST', '/close', {});
  return { id: found.id, close };
}

const assign = async (meetingId: string, body: object) =>
  parsed(await write(consultant, 'POST', assignUrl(meetingId), body), 201);

const actionsOf = async (who: Party, meetingId: string, query = '') => {
  const answer = await read(who, `${BASE}/meeting-actions?limit=100${query}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionListSchema
    .parse(answer.json())
    .items.filter((action) => action.meetingId === meetingId);
};

const detail = async (who: Party, actionId: string) => {
  const answer = await read(who, `${BASE}/meeting-actions/${actionId}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return meetingActionDetailSchema.parse(answer.json());
};

/** The titles of the caller's notices about one action, in the Arabic the people here read. */
const noticesOf = async (who: Party, actionId: string) => {
  await deliverNotices();
  const answer = await read(who, '/api/v1/me/notifications?limit=100');
  expect(answer.statusCode, answer.body).toBe(200);
  const { data } = answer.json<{ data: { title: string; record: { id: string } }[] }>();
  return data.filter((notice) => notice.record.id === actionId).map((notice) => notice.title);
};

const accept = async (actionId: string) => {
  const { rowVersion } = await detail(consultant, actionId);
  const url = `${BASE}/meeting-actions/${actionId}/accept`;
  const answer = await write(consultant, 'POST', url, { note: 'Seen on site' }, rowVersion);
  expect(answer.statusCode, answer.body).toBe(200);
};

const movedByACheck = async (actionId: string, nextCheckOn: string) => {
  const { rowVersion } = await detail(consultant, actionId);
  const url = `${BASE}/meeting-actions/${actionId}/checks`;
  const body = { result: 'partly', note: 'Half', nextCheckOn };
  const answer = await write(consultant, 'POST', url, body, rowVersion);
  expect(answer.statusCode, answer.body).toBe(200);
};

/** Saves the draft with these items and issues it, once the meeting is held. */
async function issued(meetingId: string, page: MeetingMinutesResponse, items?: object[]) {
  let draft = page.draft;
  if (items !== undefined) {
    const url = `${minutesUrl(meetingId)}/draft`;
    draft = parsed(await write(consultant, 'PUT', url, { items }, draft?.rowVersion)).draft;
  }
  return parsed(await issue(consultant, meetingId, draft?.rowVersion ?? 0)).issued;
}

describe('assigning an action while the meeting runs', () => {
  it('is_live_at_once_for_the_company_that_acts_and_in_the_draft_for_the_chair', async () => {
    const open = await running('NOW');

    const page = await assign(open.id, line('Move the hoist'));

    expect(page.draft?.items).toMatchObject([{ kind: 'action', textEn: 'Move the hoist' }]);
    expect(page.actions).toContain('assignNow');
    const theirs = await actionsOf(contractor, open.id);
    expect(theirs).toMatchObject([{ textEn: 'Move the hoist', status: 'open' }]);
    expect((await detail(contractor, theirs[0]?.id ?? '')).actions).toEqual(['reportDone']);
    // The readers of the minutes are given it when the minutes are issued, not before.
    expect(await actionsOf(client, open.id)).toEqual([]);
    expect(await actionsOf(outsider, open.id)).toEqual([]);
  });

  it('is_for_the_chair_alone_on_a_meeting_that_has_begun_and_has_no_minutes', async () => {
    const open = await running('WHO');
    const theirs = await write(contractor, 'POST', assignUrl(open.id), line('Not yours'));
    expect(theirs.statusCode, theirs.body).toBe(403);

    const coming = await meeting('SOON', { close: false });
    const early = await write(consultant, 'POST', assignUrl(coming.id), line('Too early'));
    expect(early.statusCode, early.body).toBe(422);

    const page = await assign(open.id, line('Send the log'));
    await open.close();
    await issued(open.id, page);
    const late = await write(consultant, 'POST', assignUrl(open.id), line('Too late'));
    expect(late.statusCode, late.body).toBe(409);
  });

  it('refuses_what_the_minutes_would_refuse_and_writes_nothing', async () => {
    const open = await running('BAD');

    const answer = await write(
      consultant,
      'POST',
      assignUrl(open.id),
      line('For nobody', { organisationId: randomUUID() }),
    );

    expect(answer.statusCode, answer.body).toBe(422);
    expect(await actionsOf(consultant, open.id)).toEqual([]);
    expect(parsed(await read(consultant, minutesUrl(open.id))).draft).toBeNull();
  });
});

describe('issuing minutes that hold an action already live', () => {
  it('confirms_it_without_a_second_one_and_without_a_step', async () => {
    const open = await running('SAME');
    const page = await assign(open.id, line('Send the method statement'));
    const [before] = await actionsOf(consultant, open.id);
    await open.close();

    const minutes = await issued(open.id, page);

    expect(minutes?.items[0]?.action).toMatchObject({ id: before?.id, ref: before?.ref });
    expect(await actionsOf(consultant, open.id)).toHaveLength(1);
    expect((await detail(contractor, before?.id ?? '')).history).toEqual([]);
    expect(await actionsOf(client, open.id)).toHaveLength(1);
  });

  it('changes_nothing_when_a_colleague_of_the_chair_issues_them_unchanged', async () => {
    const colleague = await colleagueOf(consultant, 'resident_engineer');
    const open = await running('TWO');
    await assign(open.id, line('Still open'));
    const page = await assign(open.id, line('Already done'));
    const live = await actionsOf(consultant, open.id);
    const done = live.find((one) => one.textEn === 'Already done');
    await accept(done?.id ?? '');
    await open.close();

    const answer = await issue(colleague, open.id, page.draft?.rowVersion ?? 0);

    expect(answer.statusCode, answer.body).toBe(200);
    for (const action of live) {
      const after = await detail(contractor, action.id);
      expect(after.checker?.userId).toBe(consultant.person.userId);
      expect(after.history.filter((entry) => entry.kind === 'changed')).toEqual([]);
    }
  });

  it.each([
    ['DAY', 'names none', {}],
    ['SAID', 'still names its day', { checkOn: inDays(4) }],
  ])('keeps_the_day_a_check_moved_to_%s_when_the_line_%s', async (code, _, named) => {
    const open = await running(code);
    const page = await assign(open.id, line('Send the log', named));
    const [before] = await actionsOf(consultant, open.id);
    // Twice: what the line said is remembered from before the first move.
    await movedByACheck(before?.id ?? '', inDays(8));
    await movedByACheck(before?.id ?? '', inDays(9));
    await open.close();

    await issued(open.id, page);

    const after = await detail(contractor, before?.id ?? '');
    expect(after.checkOn).toBe(inDays(9));
    expect(after.history.filter((entry) => entry.kind === 'changed')).toEqual([]);
  });

  it('takes_a_check_day_that_the_minutes_change_over_one_that_a_check_moved', async () => {
    const open = await running('NEWDAY');
    const page = await assign(open.id, line('Send the log', { checkOn: inDays(4) }));
    const [before] = await actionsOf(consultant, open.id);
    await movedByACheck(before?.id ?? '', inDays(8));
    await open.close();

    const item = page.draft?.items[0];
    await issued(open.id, page, [{ ...item, action: { ...item?.action, checkOn: inDays(6) } }]);

    expect((await detail(contractor, before?.id ?? '')).checkOn).toBe(inDays(6));
  });

  it('drops_a_moved_check_day_that_the_new_due_date_has_passed', async () => {
    const open = await running('PAST');
    const page = await assign(open.id, line('Send the log', { checkOn: inDays(20) }));
    const [before] = await actionsOf(consultant, open.id);
    await movedByACheck(before?.id ?? '', inDays(5));
    await open.close();

    const item = page.draft?.items[0];
    await issued(open.id, page, [{ ...item, action: { ...item?.action, dueOn: inDays(10) } }]);

    const after = await detail(contractor, before?.id ?? '');
    expect(after).toMatchObject({ dueOn: inDays(10), checkOn: inDays(20) });
  });

  // The order every writer keeps is draft, number, audit. Holding the audit chain lines the two
  // requests up: one that audits before it numbers then deadlocks with the other.
  it('numbers_two_actions_asked_at_the_same_moment', async () => {
    const started = await running('RACE');
    await assign(started.id, line('Starts the draft'));
    // Closing makes the next meeting of the series.
    await started.close();
    const fresh = await theOneAfter(started.id);
    const ask = (id: string) => write(consultant, 'POST', assignUrl(id), line('At once'));

    const answers = await holding(
      'select pg_advisory_xact_lock($1::bigint)',
      [chainLockKey(TENANT).toString()],
      async (waiters) => {
        const first = ask(fresh.id);
        await waiters(1);
        const second = ask(started.id);
        await waiters(2);
        return [first, second] as const;
      },
    ).then((asked) => Promise.all(asked));

    expect(answers.map((answer) => answer.statusCode)).toEqual([201, 201]);
  }, 60_000);

  it('takes_the_cost_mark_without_a_step_since_nothing_asked_of_anyone_changed', async () => {
    const open = await running('COST');
    const page = await assign(open.id, line('Price the change'));
    const [before] = await actionsOf(consultant, open.id);
    await open.close();

    await issued(open.id, page, [{ ...page.draft?.items[0], hasCost: true }]);

    const after = await detail(contractor, before?.id ?? '');
    expect(after).toMatchObject({ hasCost: true, history: [] });
  });

  it('changes_it_to_what_the_minutes_say_and_shows_the_difference', async () => {
    const open = await running('CHG');
    const page = await assign(open.id, line('Send the log'));
    const [before] = await actionsOf(consultant, open.id);
    await open.close();

    await issued(open.id, page, [
      {
        ...page.draft?.items[0],
        textEn: 'Send the full log',
        action: { ...page.draft?.items[0]?.action, dueOn: inDays(5), checkOn: inDays(6) },
      },
    ]);

    const after = await detail(contractor, before?.id ?? '');
    expect(after).toMatchObject({
      ref: before?.ref,
      textEn: 'Send the full log',
      dueOn: inDays(5),
      checkOn: inDays(6),
    });
    expect(after.history).toMatchObject([
      {
        kind: 'changed',
        changes: [
          { field: 'textEn', from: 'Send the log', to: 'Send the full log' },
          { field: 'dueOn', from: inDays(3), to: inDays(5) },
          { field: 'checkOn', from: inDays(3), to: inDays(6) },
        ],
      },
    ]);
    const told = await noticesOf(contractor, before?.id ?? '');
    expect(told).toEqual(['غيّر المحضر إجراءً مسندًا إليكم']);
    expect(await noticesOf(consultant, before?.id ?? '')).toEqual([]);
  });

  it('cancels_it_when_its_line_is_gone', async () => {
    const open = await running('GONE');
    const first = await assign(open.id, line('Dropped'));
    const page = await assign(open.id, line('Kept'));
    const dropped = (await actionsOf(consultant, open.id)).find((one) => one.textEn === 'Dropped');
    await open.close();

    await issued(open.id, page, [{ ...page.draft?.items[1] }]);

    expect(first.draft?.items).toHaveLength(1);
    const after = await detail(contractor, dropped?.id ?? '');
    expect(after.status).toBe('cancelled');
    expect(after.actions).toEqual([]);
    expect((await detail(consultant, dropped?.id ?? '')).actions).toEqual([]);
    expect(after.history).toMatchObject([{ kind: 'cancelled' }]);
    expect((await actionsOf(contractor, open.id, '&open=true')).map((one) => one.textEn)).toEqual([
      'Kept',
    ]);
    const report = await write(
      contractor,
      'POST',
      `${BASE}/meeting-actions/${dropped?.id}/report-done`,
      { note: 'Done' },
      after.rowVersion,
    );
    expect(report.statusCode, report.body).toBe(422);
    const told = await noticesOf(contractor, dropped?.id ?? '');
    expect(told).toEqual(['ألغى المحضر إجراءً مسندًا إليكم']);
  });

  it('replaces_it_when_its_line_asks_another_company', async () => {
    const open = await running('OTH');
    const page = await assign(open.id, line('Check the drawings'));
    const [before] = await actionsOf(consultant, open.id);
    await open.close();

    const minutes = await issued(open.id, page, [
      {
        ...page.draft?.items[0],
        action: { organisationId: consultant.person.organisationId, dueOn: inDays(3) },
      },
    ]);

    expect(minutes?.items[0]?.action?.id).not.toBe(before?.id);
    expect(minutes?.items[0]?.action?.ref).not.toBe(before?.ref);
    expect((await detail(contractor, before?.id ?? '')).status).toBe('cancelled');
  });

  it('leaves_accepted_work_accepted_when_its_line_is_gone', async () => {
    const open = await running('DONE');
    await assign(open.id, line('Already done'));
    const page = await assign(open.id, line('Still to do'));
    const done = (await actionsOf(consultant, open.id)).find(
      (one) => one.textEn === 'Already done',
    );
    const accepted = await write(
      consultant,
      'POST',
      `${BASE}/meeting-actions/${done?.id}/accept`,
      { note: 'Seen on site' },
      done?.rowVersion,
    );
    expect(accepted.statusCode, accepted.body).toBe(200);
    await open.close();

    await issued(open.id, page, [{ ...page.draft?.items[1] }]);

    expect((await detail(contractor, done?.id ?? '')).status).toBe('accepted');
  });

  it('reopens_reported_work_when_the_minutes_ask_for_something_else', async () => {
    const open = await running('AGAIN');
    const page = await assign(open.id, line('Send page 1'));
    const [before] = await actionsOf(contractor, open.id);
    const report = await write(
      contractor,
      'POST',
      `${BASE}/meeting-actions/${before?.id}/report-done`,
      { note: 'Sent' },
      before?.rowVersion,
    );
    expect(report.statusCode, report.body).toBe(200);
    await open.close();

    await issued(open.id, page, [{ ...page.draft?.items[0], textEn: 'Send every page' }]);

    expect((await detail(contractor, before?.id ?? '')).status).toBe('open');
  });

  it.each([
    ['WRD', 'its words', { textEn: 'Something more' }],
    ['MOV', 'the company asked', { action: { organisationId: 'consultant', dueOn: inDays(3) } }],
  ])('is_not_issued_when_accepted_work_has_other_%s_in_the_minutes', async (code, _, change) => {
    const open = await running(code);
    const page = await assign(open.id, line('Already done'));
    const [done] = await actionsOf(consultant, open.id);
    const accepted = await write(
      consultant,
      'POST',
      `${BASE}/meeting-actions/${done?.id}/accept`,
      { note: 'Seen on site' },
      done?.rowVersion,
    );
    expect(accepted.statusCode, accepted.body).toBe(200);
    await open.close();
    const action =
      'action' in change
        ? { ...change.action, organisationId: consultant.person.organisationId }
        : page.draft?.items[0]?.action;
    const saved = parsed(
      await write(
        consultant,
        'PUT',
        `${minutesUrl(open.id)}/draft`,
        { items: [{ ...page.draft?.items[0], ...change, action }] },
        page.draft?.rowVersion,
      ),
    );

    const answer = await issue(consultant, open.id, saved.draft?.rowVersion ?? 0);

    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({ code: 'MINUTES_INVALID' });
    expect(answer.body).toContain(done?.ref);
    expect(await detail(consultant, done?.id ?? '')).toMatchObject({
      status: 'accepted',
      textEn: 'Already done',
    });
  });

  it('shows_what_was_replaced_to_the_parties_of_the_action_alone', async () => {
    const open = await running('PRIV');
    const page = await assign(open.id, line('A first wording'));
    const [before] = await actionsOf(consultant, open.id);
    await open.close();
    await issued(open.id, page, [{ ...page.draft?.items[0], textEn: 'The agreed wording' }]);

    const theirs = await detail(client, before?.id ?? '');

    expect(theirs.history).toMatchObject([{ kind: 'changed', changes: null }]);
    expect(JSON.stringify(theirs)).not.toContain('A first wording');
    expect((await detail(consultant, before?.id ?? '')).history[0]?.changes).toHaveLength(1);
  });

  it('lets_only_the_company_that_raised_it_change_what_it_asks_in_the_database', async () => {
    const open = await running('DBW');
    await assign(open.id, line('As asked'));
    const [action] = await actionsOf(consultant, open.id);
    const reword = `update meeting_actions set text_en = 'Something else' where id = '${action?.id}'`;

    await expect(asCompany(contractor, reword)).rejects.toMatchObject({
      cause: { constraint: 'meeting_actions_wording_by_raiser' },
    });
    await expect(asCompany(consultant, reword)).resolves.toBeDefined();
    const accepted = await write(
      consultant,
      'POST',
      `${BASE}/meeting-actions/${action?.id}/accept`,
      { note: 'Seen' },
      (await detail(consultant, action?.id ?? '')).rowVersion,
    );
    expect(accepted.statusCode, accepted.body).toBe(200);
    await expect(
      asCompany(consultant, reword.replace('Something', 'Anything')),
    ).rejects.toMatchObject({ cause: { constraint: 'meeting_actions_accepted_wording' } });
  });
});
