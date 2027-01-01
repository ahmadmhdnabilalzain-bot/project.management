/**
 * A decision from draft to answer with real sessions (M17-2a): what may be sent, who may answer,
 * what the answer writes, and what every other company is told.
 */
import { randomUUID } from 'node:crypto';
import type {
  DecisionDetail,
  DecisionListResponse,
  DecisionUpdateList,
  WorkItemListResponse,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  ownGet,
  run,
  startStory,
  stopStory,
  type Person,
} from '../document-control/submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

const BASE = '/client-decisions';

const complete = {
  titleEn: 'Lobby floor finish',
  category: 'finish_selection',
  lang: 'en',
  addressedOrganisationId: IDS.client,
  dueDate: '2099-03-01',
  dueReasonCode: 'no_programme_link',
  description: 'Two stones are equal in the specification.',
  effectAreas: ['programme'],
  lateEffectText: 'The stone is ordered late.',
  lateEffectLang: 'en',
};

type Response = Awaited<ReturnType<typeof call>>;

const codeOf = (response: Response) => response.json<{ code: string }>().code;

const read = async (who: Person, id: string) =>
  (await call(who, 'GET', `${BASE}/${id}`)).json<DecisionDetail>();

async function created(overrides: Record<string, unknown> = {}, who: Person = 'manager') {
  const response = await call(who, 'POST', BASE, { body: { ...complete, ...overrides } });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
}

async function option(id: string, labelEn: string) {
  const response = await call('manager', 'POST', `${BASE}/${id}/options`, {
    body: { labelEn, lang: 'en' },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
}

/** A complete choice with two options, not yet sent. */
async function ready(overrides: Record<string, unknown> = {}): Promise<DecisionDetail> {
  const { id } = await created(overrides);
  await option(id, 'Marble');
  return option(id, 'Granite');
}

async function step(who: Person, id: string, verb: string, body?: Record<string, unknown>) {
  const { rowVersion } = await read(who, id);
  return call(who, 'POST', `${BASE}/${id}/${verb}`, {
    ...(body === undefined ? {} : { body }),
    version: rowVersion,
  });
}

async function stepped(who: Person, id: string, verb: string, body?: Record<string, unknown>) {
  const response = await step(who, id, verb, body);
  expect(response.statusCode, response.body).toBe(verb === 'supersede' ? 201 : 200);
  return response.json<DecisionDetail>();
}

async function sent(overrides: Record<string, unknown> = {}): Promise<DecisionDetail> {
  const { id } = await ready(overrides);
  return stepped('manager', id, 'submit');
}

async function decided(): Promise<DecisionDetail> {
  const decision = await sent();
  return stepped('developer', decision.id, 'answer', {
    selectedOptionId: decision.options[0]?.id,
  });
}

const workOf = async (who: Person, id: string) => {
  const response = await ownGet(who, '/api/v1/me/work-items?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return response
    .json<WorkItemListResponse>()
    .data.filter((item) => JSON.stringify(item).includes(id));
};

const history = async (id: string) =>
  (await call('manager', 'GET', `${BASE}/${id}/updates`))
    .json<DecisionUpdateList>()
    .data.map((row) => row.kind);

describe('sending a decision to the client', () => {
  it.each([
    ['description', { description: null }],
    ['effect of being late', { lateEffectText: null, lateEffectLang: null }],
    ['effect area', { effectAreas: [] }],
  ])('needs the %s', async (_name, missing) => {
    const { id } = await ready(missing);
    const response = await step('manager', id, 'submit');
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('DECISION_INCOMPLETE');
    expect((await read('manager', id)).status).toBe('draft');
  });

  it('is asked of the owner side only', async () => {
    const { id } = await ready({ addressedOrganisationId: IDS.consultant });
    const response = await step('manager', id, 'submit');
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('DECISION_ADDRESSEE_NOT_OWNER_SIDE');
  });

  it('needs two options for a choice and none for a question', async () => {
    const one = await created();
    await option(one.id, 'Marble');
    expect(codeOf(await step('manager', one.id, 'submit'))).toBe('DECISION_OPTIONS_REQUIRED');
    const question = await created({ responseKind: 'answer' });
    await option(question.id, 'Marble');
    expect(codeOf(await step('manager', question.id, 'submit'))).toBe('DECISION_OPTIONS_REQUIRED');
  });

  it('needs the current version and the company that raised it', async () => {
    const { id, rowVersion } = await ready();
    const stale = await call('manager', 'POST', `${BASE}/${id}/submit`, { version: 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    for (const [who, status] of [
      ['engineer', 403],
      ['developer', 403],
      ['resident', 404],
      ['stranger', 404],
    ] as const) {
      const response = await call(who, 'POST', `${BASE}/${id}/submit`, { version: rowVersion });
      expect(response.statusCode, `${who}: ${response.body}`).toBe(status);
    }
  });

  it('numbers it, shows it to the company asked and puts it in their work', async () => {
    const draft = await ready();
    expect(await workOf('developer', draft.id)).toHaveLength(0);
    const hidden = await call('developer', 'GET', `${BASE}/${draft.id}`);
    expect(hidden.statusCode).toBe(404);

    const response = await step('manager', draft.id, 'submit');

    expect(response.statusCode, response.body).toBe(200);
    const decision = response.json<DecisionDetail>();
    expect(decision).toMatchObject({ status: 'open', overdue: false, actions: ['withdraw'] });
    expect(decision.reference).toMatch(/^DEC-/);
    expect(response.headers.etag).toBe(`"${String(decision.rowVersion)}"`);
    expect((await read('developer', draft.id)).actions).toEqual(['answer', 'return']);
    expect(await workOf('developer', draft.id)).toHaveLength(1);
    expect(await history(draft.id)).toContain('submitted');
    for (const who of ['resident', 'stranger'] as const) {
      expect((await call(who, 'GET', `${BASE}/${draft.id}`)).statusCode, who).toBe(404);
      const list = await call(who, 'GET', BASE);
      expect(list.json<DecisionListResponse>().data.map((row) => row.id)).not.toContain(draft.id);
      expect(await workOf(who, draft.id), who).toHaveLength(0);
    }
  });

  it('is refused, and left a draft, when nobody of the company could answer', async () => {
    const { id } = await ready();
    await run(
      `update project_members set deleted_at = now() where participant_id in (
         select id from participants where organisation_id = $1)`,
      [IDS.client],
    );
    try {
      const response = await step('manager', id, 'submit');
      expect(response.statusCode, response.body).toBe(422);
      expect(codeOf(response)).toBe('DECISION_NO_ANSWERER');
      expect(await read('manager', id)).toMatchObject({ status: 'draft', reference: null });
    } finally {
      await run(
        `update project_members set deleted_at = null where participant_id in (
           select id from participants where organisation_id = $1)`,
        [IDS.client],
      );
    }
  });
});

describe('what goes out with a decision', () => {
  it('waits until every file on it has passed its check', async () => {
    const { id } = await ready();
    const upload = await call('manager', 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId: id,
        filename: 'sample.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
      },
    });
    expect(upload.statusCode, upload.body).toBe(201);

    const response = await step('manager', id, 'submit');

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('DECISION_FILE_NOT_READY');
  });

  it('holds back a clean file that was never given a role, until it has one', async () => {
    const { id } = await ready();
    const upload = await call('manager', 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId: id,
        filename: 'prices.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
      },
    });
    const { attachment } = upload.json<{ attachment: { id: string } }>();
    // The scan is not part of this story: the file is as a passed check leaves it.
    await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
      attachment.id,
      'a'.repeat(64),
    ]);
    await run(`update grt_attachments set status = 'clean' where id = $1`, [attachment.id]);
    expect(codeOf(await step('manager', id, 'submit'))).toBe('DECISION_FILE_NOT_READY');
    const placed = await call('manager', 'POST', `${BASE}/${id}/files`, {
      body: { attachmentId: attachment.id, role: 'decision_support', containsPrices: false },
    });
    expect(placed.statusCode, placed.body).toBe(201);
    await stepped('manager', id, 'submit');
  });

  it('is not held back by a file that was taken off again', async () => {
    const { id } = await ready();
    const upload = await call('manager', 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId: id,
        filename: 'wrong-file.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
      },
    });
    const { attachment } = upload.json<{ attachment: { id: string } }>();
    const placed = await call('manager', 'POST', `${BASE}/${id}/files`, {
      body: { attachmentId: attachment.id, role: 'decision_support', containsPrices: false },
    });
    const [row] = placed.json<DecisionDetail>().files;

    const removed = await call('manager', 'DELETE', `${BASE}/${id}/files/${row?.id}`);

    expect(removed.statusCode, removed.body).toBe(200);
    const listed = await call(
      'manager',
      'GET',
      `/attachments?recordType=client_decision&recordId=${id}`,
    );
    expect(listed.json<{ items: unknown[] }>().items).toEqual([]);
    await stepped('manager', id, 'submit');
  });

  it('shows another company a file only once it has gone out with the decision', async () => {
    const { id } = await sent();
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    const upload = await call('manager', 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId: id,
        filename: 'darker.pdf',
        contentType: 'application/pdf',
        sizeBytes: 12,
      },
    });
    const fileId = upload.json<{ attachment: { id: string } }>().attachment.id;
    await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
      fileId,
      'b'.repeat(64),
    ]);
    await run(`update grt_attachments set status = 'clean' where id = $1`, [fileId]);
    const seen = async (who: Person) => {
      const listed = await call(
        who,
        'GET',
        `/attachments?recordType=client_decision&recordId=${id}`,
      );
      expect(listed.statusCode, listed.body).toBe(200);
      const inList = listed
        .json<{ items: { id: string }[] }>()
        .items.some((item) => item.id === fileId);
      return [(await call(who, 'GET', `/attachments/${fileId}`)).statusCode, inList];
    };

    expect(await seen('manager')).toEqual([200, true]);
    expect(await seen('developer'), 'no role yet').toEqual([404, false]);
    const placed = await call('manager', 'POST', `${BASE}/${id}/files`, {
      body: { attachmentId: fileId, role: 'decision_support', containsPrices: false },
    });
    expect(placed.statusCode, placed.body).toBe(201);
    expect(await seen('developer'), 'not sent yet').toEqual([404, false]);

    await stepped('manager', id, 'submit');

    expect(await seen('developer')).toEqual([200, true]);
  });

  it('does not change the company asked once it has been sent', async () => {
    const { id } = await sent();
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    const { rowVersion } = await read('manager', id);
    const response = await call('manager', 'PATCH', `${BASE}/${id}`, {
      body: { addressedOrganisationId: IDS.consultant },
      version: rowVersion,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).addressedOrganisationId).toBe(IDS.client);
  });

  it('is read, and only read, by the company it affects', async () => {
    const { id } = await created({ affectedOrganisationId: IDS.contractor }, 'resident');
    for (const labelEn of ['Marble', 'Granite']) {
      const added = await call('resident', 'POST', `${BASE}/${id}/options`, {
        body: { labelEn, lang: 'en' },
      });
      expect(added.statusCode, added.body).toBe(201);
    }
    expect((await call('manager', 'GET', `${BASE}/${id}`)).statusCode).toBe(404);

    await stepped('resident', id, 'submit');

    expect(await read('manager', id)).toMatchObject({ status: 'open', actions: [] });
    expect(await workOf('manager', id)).toHaveLength(0);
    const { rowVersion } = await read('manager', id);
    const answer = await call('manager', 'POST', `${BASE}/${id}/withdraw`, {
      body: { reason: 'Not mine.' },
      version: rowVersion,
    });
    expect(answer.statusCode, answer.body).toBe(403);
  });

  it('is sent once when the same request is repeated', async () => {
    const { id, rowVersion } = await ready();
    const key = randomUUID();
    const first = await call('manager', 'POST', `${BASE}/${id}/submit`, {
      version: rowVersion,
      key,
    });
    const second = await call('manager', 'POST', `${BASE}/${id}/submit`, {
      version: rowVersion,
      key,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect((await history(id)).filter((kind) => kind === 'submitted')).toHaveLength(1);
  });
});

describe('the answer of the client', () => {
  it('is given by the company asked, once, with one of the options', async () => {
    const { id, options } = await sent();
    for (const [who, status] of [
      ['manager', 403],
      ['resident', 403],
      ['stranger', 403],
    ] as const) {
      const response = await call(who, 'POST', `${BASE}/${id}/answer`, {
        body: { selectedOptionId: options[0]?.id },
        version: 1,
      });
      expect(response.statusCode, `${who}: ${response.body}`).toBe(status);
    }
    const none = await step('developer', id, 'answer', { note: 'Either.' });
    expect(codeOf(none)).toBe('DECISION_ANSWER_REQUIRED');

    const answered = await stepped('developer', id, 'answer', {
      selectedOptionId: options[1]?.id,
      note: 'Use the granite.',
    });

    expect(answered).toMatchObject({
      status: 'decided',
      selectedOptionId: options[1]?.id,
      decisionNote: 'Use the granite.',
      daysLate: 0,
      overdue: false,
      actions: [],
    });
    expect(await read('manager', id)).toMatchObject({ status: 'decided', actions: ['supersede'] });
    expect(await workOf('developer', id)).toHaveLength(0);
    expect(await history(id)).toContain('decided');
    const again = await step('developer', id, 'answer', { selectedOptionId: options[0]?.id });
    expect(codeOf(again)).toBe('DECISION_NOT_OPEN');
    // A closed decision says so, whatever was sent with the request.
    expect(codeOf(await step('developer', id, 'answer', {}))).toBe('DECISION_NOT_OPEN');
  });

  it('is a text for a question', async () => {
    const draft = await created({ responseKind: 'answer' });
    await stepped('manager', draft.id, 'submit');
    expect(codeOf(await step('developer', draft.id, 'answer', {}))).toBe(
      'DECISION_ANSWER_REQUIRED',
    );
    const picked = await step('developer', draft.id, 'answer', {
      note: 'Yes.',
      selectedOptionId: randomUUID(),
    });
    expect(codeOf(picked)).toBe('DECISION_ANSWER_REQUIRED');
    const answered = await stepped('developer', draft.id, 'answer', { note: 'Yes, two doors.' });
    expect(answered).toMatchObject({ status: 'decided', decisionNote: 'Yes, two doors.' });
  });

  it('refuses an amount', async () => {
    const { id, options } = await sent();
    const response = await step('developer', id, 'answer', {
      selectedOptionId: options[0]?.id,
      note: 'Up to AED 5,000.',
    });
    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).status).toBe('open');
  });

  it('cannot be given through the engine route without the option', async () => {
    const { id } = await sent();
    const [open] = (
      await run(
        `select s.id, s.row_version from grt_workflow_step s
           join grt_workflow_instance i on i.id = s.instance_id
          where i.record_id = $1 and s.status = 'open'`,
        [id],
      )
    ).rows as { id: string; row_version: number }[];
    const response = await call('developer', 'POST', `/workflow/steps/${open?.id}/decisions`, {
      body: { outcome: 'approved' },
      version: open?.row_version ?? 0,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('DECISION_ANSWER_REQUIRED');
    expect((await read('manager', id)).status).toBe('open');
  });

  it('may be a request for other options, which comes back and goes out again', async () => {
    const { id, reference } = await sent();
    expect(codeOf(await step('manager', id, 'submit'))).toBe('DECISION_NOT_OPEN');
    const returned = await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    expect(returned.status).toBe('returned');
    expect((await read('manager', id)).actions).toEqual(['edit', 'submit', 'withdraw']);

    await option(id, 'Basalt');
    const again = await stepped('manager', id, 'submit');

    expect(again).toMatchObject({ status: 'open', reference });
    expect(await workOf('developer', id)).toHaveLength(1);
    expect(await history(id)).toEqual(expect.arrayContaining(['returned', 'resubmitted']));
  });
});

describe('taking a request back and replacing a decision', () => {
  it.each(['draft', 'open'] as const)('withdraws a %s with the reason', async (from) => {
    const { id } = from === 'draft' ? await ready() : await sent();
    const refused = await call('developer', 'POST', `${BASE}/${id}/withdraw`, {
      body: { reason: 'Not ours.' },
      version: 1,
    });
    expect(refused.statusCode, refused.body).toBe(403);

    const gone = await stepped('manager', id, 'withdraw', { reason: 'No longer needed.' });

    expect(gone).toMatchObject({ status: 'withdrawn', actions: [] });
    expect(await workOf('developer', id)).toHaveLength(0);
    expect(await history(id)).toContain('withdrawn');
    expect(codeOf(await step('manager', id, 'submit'))).toBe('DECISION_NOT_OPEN');
  });

  it('does not withdraw what is already answered', async () => {
    const { id } = await decided();
    const response = await step('manager', id, 'withdraw', { reason: 'Too late.' });
    expect(codeOf(response)).toBe('DECISION_NOT_OPEN');
    expect((await read('manager', id)).status).toBe('decided');
  });

  it('is done only by the company that raised it, not by one that may read it', async () => {
    const { id } = await created({ affectedOrganisationId: IDS.contractor }, 'resident');
    for (const labelEn of ['Marble', 'Granite']) {
      await call('resident', 'POST', `${BASE}/${id}/options`, { body: { labelEn, lang: 'en' } });
    }
    await stepped('resident', id, 'submit');
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    expect((await read('manager', id)).actions).toEqual([]);
    for (const [verb, body] of [
      ['submit', undefined],
      ['withdraw', { reason: 'Not wanted.' }],
    ] as const) {
      const response = await step('manager', id, verb, body);
      expect(response.statusCode, `${verb}: ${response.body}`).toBe(403);
    }
  });

  it('replaces a decided one by a new draft, marked on the old when sent', async () => {
    const old = await decided();
    const body = { dueDate: '2099-06-01', dueReasonCode: 'agreed_in_meeting' };
    const early = await sent();
    expect(codeOf(await step('manager', early.id, 'supersede', body))).toBe('DECISION_NOT_OPEN');

    const next = await stepped('manager', old.id, 'supersede', body);

    expect(next).toMatchObject({
      status: 'draft',
      reference: null,
      supersedesDecisionId: old.id,
      selectedOptionId: null,
      dueDate: '2099-06-01',
    });
    expect(next.options.map((row) => row.labelEn)).toEqual(['Marble', 'Granite']);
    expect((await read('manager', old.id)).supersededByDecisionId).toBeNull();
    await stepped('manager', next.id, 'submit');
    const replaced = await read('manager', old.id);
    expect(replaced).toMatchObject({ status: 'decided', supersededByDecisionId: next.id });
    expect(replaced.actions).toEqual([]);
    expect(codeOf(await step('manager', old.id, 'supersede', body))).toBe(
      'DECISION_ALREADY_SUPERSEDED',
    );
  });
});

describe('a decision past its date', () => {
  it('is marked overdue while it waits, and counts the days once answered', async () => {
    const decision = await sent({ dueDate: '2020-01-06' });
    expect(decision).toMatchObject({ status: 'open', overdue: true });
    expect(decision.daysLate).toBeGreaterThan(0);
    const answered = await stepped('developer', decision.id, 'answer', {
      selectedOptionId: decision.options[0]?.id,
    });
    expect(answered.overdue).toBe(false);
    expect(answered.daysLate).toBeGreaterThan(0);
  });

  it('is in the late part of the register only while it is undecided', async () => {
    const late = await sent({ dueDate: '2020-01-06' });
    const ahead = await sent();
    const idsOf = async (overdue: string) => {
      const page = await call('manager', 'GET', `${BASE}?limit=100&overdue=${overdue}`);
      return page.json<DecisionListResponse>().data.map((row) => row.id);
    };
    expect(await idsOf('true')).toContain(late.id);
    expect(await idsOf('true')).not.toContain(ahead.id);
    expect(await idsOf('false')).toContain(ahead.id);
    expect(await idsOf('false')).not.toContain(late.id);

    await stepped('developer', late.id, 'answer', { selectedOptionId: late.options[0]?.id });

    expect(await idsOf('true')).not.toContain(late.id);
    expect(await idsOf('false')).toContain(late.id);
  });
});

describe('why a decision came back', () => {
  it('is read on the decision, and is gone once it is sent again', async () => {
    const { id } = await sent();
    await stepped('developer', id, 'return', { comment: 'Show a darker stone.' });
    expect(await read('manager', id)).toMatchObject({ decisionNote: 'Show a darker stone.' });

    await stepped('manager', id, 'submit');

    expect(await read('manager', id)).toMatchObject({ status: 'open', decisionNote: null });
  });

  it('is read after the request was withdrawn', async () => {
    const { id } = await sent();

    await stepped('manager', id, 'withdraw', { reason: 'The client chose on site.' });

    expect(await read('developer', id)).toMatchObject({
      status: 'withdrawn',
      decisionNote: 'The client chose on site.',
    });
  });
});
