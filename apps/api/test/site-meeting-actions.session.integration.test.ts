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
  consultant,
  contractor,
  deliverNotices,
  drafted,
  fixtureRun,
  inDays,
  issue,
  meeting,
  minutesUrl,
  outsider,
  parsed,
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
  return (answer.json() as { data: { kind: string; record: { id: string } }[] }).data;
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

describe('an action of a meeting', () => {
  it('goes_to_the_company_asked_and_comes_back_to_the_company_that_checks', async () => {
    const { action } = await asked('CYC');
    expect((await seen(contractor, action.id)).actions).toEqual(['reportDone']);
    expect((await seen(consultant, action.id)).actions).toEqual(['accept']);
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
    expect(flagged).toMatchObject({ flagged: true, status: 'open', actions: ['accept'] });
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
      const { data } = answer.json() as { data: { title: string; record: { id: string } }[] };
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
    const items = (next.json() as { items: { id: string; seriesId: string }[] }).items;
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
