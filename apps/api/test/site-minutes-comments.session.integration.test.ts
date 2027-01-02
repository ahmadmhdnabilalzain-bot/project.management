import {
  issuedMinutesSchema,
  meetingMinutesSchema,
  type IssuedMinutesResponse,
} from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BASE,
  asCompany,
  client,
  colleagueOf,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  holding,
  issue,
  meeting,
  note,
  outsider,
  read,
  setStanding,
  write,
  type Party,
} from './support/minutes-world.js';

/**
 * The comment cycle of issued minutes (design 03 §3.6): a company that reads them comments within
 * three working days, the chair company answers each comment, and nothing is approved while one is
 * open. A comment is read by the company that wrote it and the chair company only.
 */

let approver: Party;

beforeAll(async () => {
  approver = await colleagueOf(consultant, 'resident_engineer');
});

interface Issued {
  readonly id: string;
  readonly itemKey: string;
}

const issuedBy = async (code: string): Promise<Issued> => {
  const held = await meeting(code);
  const page = await drafted(held.id, [note('For everybody')]);
  const answer = await issue(consultant, held.id, page.draft?.rowVersion ?? 0);
  expect(answer.statusCode, answer.body).toBe(200);
  const issued = meetingMinutesSchema.parse(answer.json()).issued;
  const itemKey = issued?.items[0]?.itemKey;
  if (issued === null || itemKey === undefined) throw new Error('Nothing was issued.');
  return { id: issued.id, itemKey };
};

const seenBy = async (who: Party, id: string): Promise<IssuedMinutesResponse> => {
  const answer = await read(who, `${BASE}/minutes/${id}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return issuedMinutesSchema.parse(answer.json());
};

const comment = (who: Party, id: string, more: object = {}) =>
  write(who, 'POST', `${BASE}/minutes/${id}/comments`, {
    text: 'The date is wrong.',
    language: 'en',
    ...more,
  });

const commented = async (who: Party, id: string, more: object = {}) => {
  const answer = await comment(who, id, more);
  expect(answer.statusCode, answer.body).toBe(201);
  const found = issuedMinutesSchema.parse(answer.json()).comments.at(-1);
  if (found === undefined) throw new Error('The comment is not shown to its writer.');
  return found;
};

const resolve = (who: Party, commentId: string, payload: object) =>
  write(who, 'PATCH', `${BASE}/minutes-comments/${commentId}`, payload);

const approve = async (id: string) => {
  const { openStep } = await seenBy(approver, id);
  if (openStep === null) throw new Error('The approver has no step to decide.');
  return write(
    approver,
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    { outcome: 'approved' },
    openStep.rowVersion,
  );
};

const codeOf = (answer: { json: () => unknown }) => (answer.json() as { code?: string }).code;

describe('a comment on issued minutes', () => {
  it('is_made_on_an_item_and_read_by_its_company_and_the_chair_only', async () => {
    const { id, itemKey } = await issuedBy('CMNT');
    expect(await seenBy(contractor, id)).toMatchObject({ canComment: true, comments: [] });

    const made = await commented(contractor, id, { itemKey });
    expect(made).toMatchObject({
      itemKey,
      text: 'The date is wrong.',
      status: 'open',
      resolutionNote: null,
    });

    for (const who of [consultant, approver]) {
      expect(await seenBy(who, id)).toMatchObject({
        canResolve: true,
        comments: [{ id: made.id, status: 'open' }],
      });
    }
    // The client side was given the minutes and not the contractor's comment.
    expect(await seenBy(client, id)).toMatchObject({ canResolve: false, comments: [] });
    expect(await asCompany(client, 'select id from meeting_minute_comments')).not.toContainEqual({
      id: made.id,
    });
  });

  it('is_refused_to_the_chair_company_and_to_a_company_that_was_not_given_the_minutes', async () => {
    const { id } = await issuedBy('CREF');
    const chair = await comment(consultant, id);
    expect(chair.statusCode, chair.body).toBe(403);
    const other = await comment(outsider, id);
    expect(other.statusCode, other.body).toBe(404);
  });

  it('is_refused_on_an_item_the_company_was_not_given_and_for_an_amount', async () => {
    const { id } = await issuedBy('CITM');
    const unknown = await comment(contractor, id, {
      itemKey: '11111111-1111-4111-8111-111111111111',
    });
    expect([unknown.statusCode, codeOf(unknown)]).toEqual([422, 'REFERENCE_INVALID']);
    const money = await comment(contractor, id, { text: 'We agreed AED 250,000.' });
    expect([money.statusCode, codeOf(money)]).toEqual([422, 'MONEY_IN_TEXT']);
  });

  it('is_refused_to_a_suspended_company', async () => {
    const { id } = await issuedBy('CSUS');
    await setStanding(contractor, 'suspended');
    try {
      const refused = await comment(contractor, id);
      expect([403, 422], refused.body).toContain(refused.statusCode);
    } finally {
      await setStanding(contractor, 'active');
    }
    expect((await seenBy(consultant, id)).comments).toEqual([]);
  });

  it('is_refused_once_the_window_of_three_working_days_has_passed', async () => {
    const { id } = await issuedBy('CWIN');
    const open = await seenBy(contractor, id);
    const days =
      (Date.parse(open.commentWindowClosesAt ?? '') - Date.parse(open.issuedAt)) / 86_400_000;
    expect(Math.round(days)).toBeGreaterThanOrEqual(3);

    await fixtureRun(
      `update meeting_minutes set comment_window_closes_at = now() - interval '1 minute' where id = $1`,
      [id],
    );
    expect(await seenBy(contractor, id)).toMatchObject({ canComment: false });
    const late = await comment(contractor, id);
    expect([late.statusCode, codeOf(late)]).toEqual([422, 'COMMENT_WINDOW_CLOSED']);
  });
});

describe('the answer to a comment', () => {
  it('is_given_by_the_chair_company_once_and_a_rejection_needs_a_reason', async () => {
    const { id } = await issuedBy('CANS');
    const made = await commented(contractor, id);

    const own = await resolve(contractor, made.id, { status: 'accepted' });
    expect(own.statusCode, own.body).toBe(403);
    const bare = await resolve(consultant, made.id, { status: 'rejected' });
    expect(bare.statusCode, bare.body).toBe(400);

    const answer = await resolve(consultant, made.id, {
      status: 'rejected',
      note: 'The date is the agreed one.',
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect((await seenBy(contractor, id)).comments).toMatchObject([
      { status: 'rejected', resolutionNote: 'The date is the agreed one.' },
    ]);

    const again = await resolve(consultant, made.id, { status: 'accepted' });
    expect([again.statusCode, codeOf(again)]).toEqual([422, 'MINUTES_COMMENT_RESOLVED']);
  });

  it('cannot_be_written_by_the_commenting_company_in_the_database', async () => {
    const { id } = await issuedBy('CDBW');
    const made = await commented(contractor, id);
    expect(
      await asCompany(
        contractor,
        `update meeting_minute_comments set status = 'accepted', resolved_at = now(),
           resolved_by = by_user_id where id = '${made.id}' returning id`,
      ),
    ).toEqual([]);
    await expect(
      asCompany(
        consultant,
        `update meeting_minute_comments set body = 'Else' where id = '${made.id}'`,
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('approval and open comments', () => {
  it('cannot_be_reopened_in_the_database_once_the_minutes_are_approved', async () => {
    const { id } = await issuedBy('CDBA');
    expect((await approve(id)).statusCode).toBe(200);
    await expect(
      asCompany(
        contractor,
        `insert into meeting_minute_comments (id, tenant_id, project_id, owner_org_id, minutes_id,
           chair_org_id, body, lang, by_user_id, by_name)
         select gen_random_uuid(), tenant_id, project_id,
           nullif(current_setting('app.party_org_id', true), '')::uuid, id, owner_org_id,
           'Late', 'en', issued_by, 'x' from meeting_minutes where id = '${id}'`,
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('lock_the_same_thing_however_the_id_in_the_address_is_written', async () => {
    const { id } = await issuedBy('CLCK');
    // The approval locks the id as the database writes it: in small letters.
    // Handed out of `holding` in an object: awaiting it inside would wait for our own lock.
    const { answer } = await holding(
      'select pg_advisory_xact_lock(hashtextextended($1, 0))',
      [id],
      async (waiters) => {
        const answer = comment(contractor, id.toUpperCase());
        const early = await Promise.race([
          waiters(1).then(() => 'waited' as const),
          answer.then(() => 'went through' as const),
        ]);
        expect(early).toBe('waited');
        return { answer };
      },
    );
    expect((await answer).statusCode).toBe(201);
  });

  it('is_refused_while_a_comment_is_open_and_given_once_it_is_answered', async () => {
    const { id } = await issuedBy('CAPR');
    const made = await commented(contractor, id);

    const refused = await approve(id);
    expect([refused.statusCode, codeOf(refused)]).toEqual([422, 'MINUTES_COMMENTS_OPEN']);
    expect((await seenBy(consultant, id)).status).toBe('issued_for_comment');

    await resolve(consultant, made.id, { status: 'accepted' });
    const answer = await approve(id);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await seenBy(contractor, id)).toMatchObject({
      status: 'approved',
      canComment: false,
    });
    const late = await comment(contractor, id);
    expect([late.statusCode, codeOf(late)]).toEqual([422, 'COMMENT_WINDOW_CLOSED']);
  });
});
