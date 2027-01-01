/**
 * Decision requests with real sessions (M17-1a): what may be written, who sees a draft, and what
 * every route answers to a company that holds nothing of it.
 */
import { randomUUID } from 'node:crypto';
import type {
  DecisionDetail,
  DecisionListResponse,
  DecisionUpdateList,
  RfiDetail,
  DecisionParties,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  call,
  fixture,
  run,
  startStory,
  stopStory,
  userOf,
  type Person,
} from '../document-control/submittal-story.fixture.js';

beforeAll(startStory);
afterAll(stopStory);

const BASE = '/client-decisions';

const valid = (overrides: Record<string, unknown> = {}) => ({
  titleEn: 'Lobby floor finish',
  category: 'finish_selection',
  lang: 'en',
  addressedOrganisationId: IDS.client,
  dueDate: '2099-03-01',
  dueReasonCode: 'no_programme_link',
  ...overrides,
});

const create = (who: Person, overrides: Record<string, unknown> = {}) =>
  call(who, 'POST', BASE, { body: valid(overrides) });

async function draft(who: Person = 'manager', overrides: Record<string, unknown> = {}) {
  const response = await create(who, overrides);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
}

const read = async (who: Person, id: string) =>
  (await call(who, 'GET', `${BASE}/${id}`)).json<DecisionDetail>();

const codeOf = (response: Awaited<ReturnType<typeof call>>) =>
  response.json<{ code: string }>().code;

const withOption = async (id: string, body: Record<string, unknown> = {}) => {
  const response = await call('manager', 'POST', `${BASE}/${id}/options`, {
    body: { labelEn: 'Marble', lang: 'en', ...body },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<DecisionDetail>();
};

const OTHERS = ['resident', 'developer', 'stranger'] as const;

const ROLES_OF = `select id from project_members where user_id = $1`;

/** Limits the project manager's role to the given trades (`'"all"'` lifts the limit). */
const limit = (disciplines: string) =>
  run(
    `update project_member_roles set abac_conditions = jsonb_build_object(
       'disciplines', $2::jsonb, 'locations', 'all')
      where role_key = 'project_manager' and project_member_id in (${ROLES_OF})`,
    [userOf('manager'), disciplines],
  );

describe('a draft decision request', () => {
  it('is not raised by a role that may only read or only decide', async () => {
    for (const who of ['engineer', 'checker', 'developer'] as const) {
      const response = await create(who);
      expect(response.statusCode, `${who}: ${response.body}`).toBe(403);
    }
  });

  it('is created by the company that asks, with its own company as the one affected', async () => {
    const response = await create('manager', { description: 'Two stones are equal in the spec.' });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.headers.etag).toBe('"1"');
    expect(response.json()).toMatchObject({
      status: 'draft',
      reference: null,
      responseKind: 'choice',
      sourceKind: 'manual',
      raisedByOrganisationId: IDS.contractor,
      affectedOrganisationId: IDS.contractor,
      addressedOrganisationId: IDS.client,
      dueBasis: 'manual',
      daysLate: 0,
      declaredSlipDays: 0,
      effectBasis: 'declared',
      actions: ['edit', 'submit', 'withdraw'],
    });
  });

  it('is seen by nobody else, on any route', async () => {
    const { id } = await draft();
    const option = (await withOption(id)).options[0];
    const version = (await read('manager', id)).rowVersion;
    const part = randomUUID();

    for (const who of OTHERS) {
      const requests = [
        call(who, 'GET', `${BASE}/${id}`),
        call(who, 'GET', `${BASE}/${id}/updates`),
        call(who, 'PATCH', `${BASE}/${id}`, { body: { titleEn: 'Mine' }, version }),
        call(who, 'POST', `${BASE}/${id}/options`, { body: { labelEn: 'Own', lang: 'en' } }),
        call(who, 'PATCH', `${BASE}/${id}/options/${option?.id}`, {
          body: { labelEn: 'Own' },
          version,
        }),
        call(who, 'DELETE', `${BASE}/${id}/options/${option?.id}`),
        call(who, 'POST', `${BASE}/${id}/links`, {
          body: { linkedKind: 'rfi', linkedId: part, relation: 'related' },
        }),
        call(who, 'DELETE', `${BASE}/${id}/links/${part}`),
        call(who, 'POST', `${BASE}/${id}/files`, {
          body: { attachmentId: part, role: 'decision_support', containsPrices: false },
        }),
        call(who, 'DELETE', `${BASE}/${id}/files/${part}`),
      ];
      for (const [index, request] of requests.entries()) {
        const response = await request;
        // The client's representative holds no right to edit, so its writes stop at the guard.
        const refusal = who === 'developer' && index > 1 ? 403 : 404;
        expect(response.statusCode, `${who} route ${index}: ${response.body}`).toBe(refusal);
      }
      const list = await call(who, 'GET', BASE);
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json<DecisionListResponse>().data.map((row) => row.id)).not.toContain(id);
    }
    expect(await read('manager', id)).toMatchObject({ titleEn: 'Lobby floor finish' });
  });

  it('is hidden by row security from another company, and from a company that only asks', async () => {
    const { id } = await draft();
    const seen = (org: string) =>
      fixture.asParty(org, async (tx) => {
        const result = await tx.execute(`select id from client_decisions where id = '${id}'`);
        return result.rows.length;
      });

    expect(await seen(IDS.contractor)).toBe(1);
    expect(await seen(IDS.client)).toBe(0);
    expect(await seen(IDS.consultant)).toBe(0);
  });

  it.each([
    ['no reason for its date', { dueReasonCode: null }, 'DECISION_DUE_REASON_REQUIRED'],
    ['no title', { titleEn: null }, 'VALIDATION_FAILED'],
    [
      'the company asked as the one affected',
      { addressedOrganisationId: IDS.contractor },
      'VALIDATION_FAILED',
    ],
    ['slip days though not critical', { slipDaysPerDayLate: 1 }, 'VALIDATION_FAILED'],
    ['a source record on a manual one', { sourceRefId: randomUUID() }, 'VALIDATION_FAILED'],
    ['a source kind with no record', { sourceKind: 'rfi' }, 'VALIDATION_FAILED'],
    [
      'a kind that is no source',
      { sourceKind: 'submittal_comment' },
      'DECISION_SOURCE_KIND_INVALID',
    ],
    [
      'a source whose module is not built',
      { sourceKind: 'meeting_item', sourceRefId: randomUUID() },
      'REFERENCE_INVALID',
    ],
    [
      'a company that is not on the project',
      { addressedOrganisationId: IDS.outsider },
      'REFERENCE_INVALID',
    ],
    [
      'another contractor as the one affected',
      { affectedOrganisationId: 'c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6' },
      'REFERENCE_INVALID',
    ],
    ['a work package of no project', { wbsNodeId: randomUUID() }, 'REFERENCE_INVALID'],
    ['a location of no project', { locationNodeId: randomUUID() }, 'REFERENCE_INVALID'],
  ])('is refused with %s', async (_case, overrides, code) => {
    const response = await create('manager', overrides);

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe(code);
  });

  it.each(['titleEn', 'titleAr', 'description', 'lateEffectText'])(
    'takes no amount in %s',
    async (field) => {
      const before = await run(`select count(*) from client_decisions`, []);

      const response = await create('manager', { [field]: 'Adds AED 25,000 to the works' });

      expect(response.statusCode, response.body).toBe(422);
      expect(await run(`select count(*) from client_decisions`, [])).toMatchObject({
        rows: before.rows,
      });
    },
  );

  it.each([
    ['labelEn', 'Marble, AED 900 per m2'],
    ['labelAr', 'رخام بسعر ٩٠٠ درهم'],
    ['description', 'Costs AED 900 more'],
  ])('takes no amount in the %s of an option', async (field, value) => {
    const { id } = await draft();

    const response = await call('manager', 'POST', `${BASE}/${id}/options`, {
      body: { labelEn: 'Marble', lang: 'en', [field]: value },
    });

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).options).toHaveLength(0);
  });

  it('may name another company when the consultant asks', async () => {
    const own = await draft('resident', {
      affectedOrganisationId: IDS.contractor,
      addressedOrganisationId: IDS.client,
    });

    expect(own.raisedByOrganisationId).toBe(IDS.consultant);
    expect((await call('manager', 'GET', `${BASE}/${own.id}`)).statusCode).toBe(404);
  });

  it('must say who is affected when the company that asks is not the contractor', async () => {
    const response = await create('resident', { addressedOrganisationId: IDS.client });

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('VALIDATION_FAILED');
  });

  it('is changed with its version, and records a changed date', async () => {
    const { id } = await draft();

    const stale = await call('manager', 'PATCH', `${BASE}/${id}`, {
      body: { titleEn: 'Old' },
      version: 7,
    });
    expect(stale.statusCode, stale.body).toBe(409);

    const saved = await call('manager', 'PATCH', `${BASE}/${id}`, {
      body: { dueDate: '2099-04-01', dueReasonCode: 'agreed_in_meeting' },
      version: 1,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ dueDate: '2099-04-01', rowVersion: 2 });
    expect(saved.headers.etag).toBe('"2"');

    const history = (
      await call('manager', 'GET', `${BASE}/${id}/updates`)
    ).json<DecisionUpdateList>();
    expect(history.data.map((row) => [row.kind, row.dueDateBefore, row.dueDateAfter])).toEqual([
      ['created', null, '2099-03-01'],
      ['redated', '2099-03-01', '2099-04-01'],
    ]);
  });

  it('keeps its rules when changed', async () => {
    const { id } = await draft('manager', { criticalToHandover: true, slipDaysPerDayLate: 2 });

    const response = await call('manager', 'PATCH', `${BASE}/${id}`, {
      body: { criticalToHandover: false },
      version: 1,
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('takes no change once it has been sent', async () => {
    const { id } = await draft();
    const option = (await withOption(id)).options[0];
    await run(`update client_decisions set status = 'open' where id = $1`, [id]);
    const { rowVersion, actions } = await read('manager', id);
    expect(actions).toEqual(['withdraw']);

    const attempts = [
      call('manager', 'PATCH', `${BASE}/${id}`, { body: { titleEn: 'New' }, version: rowVersion }),
      call('manager', 'POST', `${BASE}/${id}/options`, { body: { labelEn: 'Tile', lang: 'en' } }),
      call('manager', 'DELETE', `${BASE}/${id}/options/${option?.id}`),
    ];

    for (const attempt of attempts) {
      const response = await attempt;
      expect(response.statusCode, response.body).toBe(422);
      expect(codeOf(response)).toBe('DECISION_NOT_OPEN');
    }
  });

  it('writes its history once and for all', async () => {
    const { id } = await draft();

    await expect(
      run(`update client_decision_updates set kind = 'edited' where decision_id = $1`, [id]),
    ).rejects.toThrow(/append/i);
    await expect(
      run(`delete from client_decision_updates where decision_id = $1`, [id]),
    ).rejects.toThrow(/append/i);
  });
});

describe('a role limited to one trade', () => {
  it('raises nothing in another trade, and moves nothing into it', async () => {
    await limit('["MEP"]');
    try {
      const outside = await create('manager', { disciplineCode: 'ARC' });
      expect(outside.statusCode, outside.body).toBe(403);

      const { id } = await draft('manager', { disciplineCode: 'MEP' });
      const moved = await call('manager', 'PATCH', `${BASE}/${id}`, {
        body: { disciplineCode: 'ARC' },
        version: 1,
      });
      expect(moved.statusCode, moved.body).toBe(403);
    } finally {
      await limit('"all"');
    }
  });

  it('neither reads nor lists a decision of another trade', async () => {
    const { id } = await draft('manager', { disciplineCode: 'ARC', category: 'scope_choice' });
    await limit('["MEP"]');
    try {
      expect((await call('manager', 'GET', `${BASE}/${id}`)).statusCode).toBe(404);
      const list = await call('manager', 'GET', `${BASE}?category=scope_choice`);
      expect(list.json<DecisionListResponse>().data).toEqual([]);
    } finally {
      await limit('"all"');
    }
  });

  it('reads, and does not write, what another of the person’s roles shows', async () => {
    const { id } = await draft('manager', { disciplineCode: 'ARC' });
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'site_engineer', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1`,
      [userOf('manager')],
    );
    await limit('["MEP"]');
    try {
      expect((await read('manager', id)).actions).toEqual([]);
      const option = await call('manager', 'POST', `${BASE}/${id}/options`, {
        body: { labelEn: 'Tile', lang: 'en' },
      });
      expect(option.statusCode, option.body).toBe(403);
    } finally {
      await limit('"all"');
      await run(
        `delete from project_member_roles
          where role_key = 'site_engineer' and project_member_id in (${ROLES_OF})`,
        [userOf('manager')],
      );
    }
  });
});

describe('what a decision does not hold', () => {
  it('is an unknown company, source or part', async () => {
    const consultant = await create('resident', {
      affectedOrganisationId: IDS.outsider,
      addressedOrganisationId: IDS.client,
    });
    expect(codeOf(consultant)).toBe('REFERENCE_INVALID');

    const { id } = await draft();
    const renamedSource = await call('manager', 'PATCH', `${BASE}/${id}`, {
      body: { sourceKind: 'rfi', sourceRefId: randomUUID() },
      version: 1,
    });
    expect(codeOf(renamedSource)).toBe('REFERENCE_INVALID');

    const missing = randomUUID();
    const requests = [
      call('manager', 'PATCH', `${BASE}/${id}/options/${missing}`, {
        body: { labelEn: 'Tile' },
        version: 1,
      }),
      call('manager', 'DELETE', `${BASE}/${id}/options/${missing}`),
      call('manager', 'DELETE', `${BASE}/${id}/links/${missing}`),
      call('manager', 'DELETE', `${BASE}/${id}/files/${missing}`),
    ];
    for (const [index, request] of requests.entries()) {
      const response = await request;
      expect(response.statusCode, `route ${index}: ${response.body}`).toBe(404);
    }
    expect((await read('manager', id)).rowVersion).toBe(1);
  });
});

describe('the options of a decision', () => {
  it('are numbered, and only one is recommended', async () => {
    const { id } = await draft();
    await withOption(id, { recommended: true });

    const second = await withOption(id, { labelEn: 'Granite', recommended: true });

    expect(second.options.map((o) => [o.optionNo, o.labelEn, o.recommended])).toEqual([
      [1, 'Marble', false],
      [2, 'Granite', true],
    ]);
    expect(second.rowVersion).toBe(3);
  });

  it('give a removed number to the next one, and stop at ten', async () => {
    const { id } = await draft();
    const first = await withOption(id);
    await withOption(id, { labelEn: 'Granite' });
    const removed = await call(
      'manager',
      'DELETE',
      `${BASE}/${id}/options/${first.options[0]?.id}`,
    );
    expect(removed.statusCode, removed.body).toBe(200);

    const again = await withOption(id, { labelEn: 'Terrazzo' });
    expect(again.options.map((o) => o.optionNo)).toEqual([1, 2]);

    for (let number = 3; number <= 10; number += 1) await withOption(id);
    const eleventh = await call('manager', 'POST', `${BASE}/${id}/options`, {
      body: { labelEn: 'One more', lang: 'en' },
    });
    expect(eleventh.statusCode, eleventh.body).toBe(422);
  });

  it('are changed with the version of the decision, and keep a label', async () => {
    const { id } = await draft();
    const { options, rowVersion } = await withOption(id);
    const path = `${BASE}/${id}/options/${options[0]?.id}`;

    const bare = await call('manager', 'PATCH', path, {
      body: { labelEn: null },
      version: rowVersion,
    });
    expect(bare.statusCode, bare.body).toBe(422);
    const renamed = await call('manager', 'PATCH', path, {
      body: { labelAr: 'رخام' },
      version: rowVersion,
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json<DecisionDetail>().options[0]).toMatchObject({
      labelEn: 'Marble',
      labelAr: 'رخام',
    });
  });

  it('are added once when the request is sent twice', async () => {
    const { id } = await draft();
    const key = randomUUID();
    const send = () =>
      call('manager', 'POST', `${BASE}/${id}/options`, {
        body: { labelEn: 'Marble', lang: 'en' },
        key,
      });

    const first = await send();
    const second = await send();

    expect(second.statusCode, second.body).toBe(first.statusCode);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect((await read('manager', id)).options).toHaveLength(1);
  });
});

describe('what holds under a second request', () => {
  const marble = (id: string, key: string = randomUUID()) =>
    call('manager', 'POST', `${BASE}/${id}/options`, {
      body: { labelEn: 'Marble', lang: 'en' },
      key,
    });

  it('asks for the right again when a key is repeated', async () => {
    const { id } = await draft('manager', { disciplineCode: 'ARC', category: 'scope_choice' });
    const key = randomUUID();
    expect((await marble(id, key)).statusCode).toBe(201);
    await limit('["MEP"]');
    try {
      const again = await marble(id, key);
      expect(again.statusCode, again.body).toBeGreaterThanOrEqual(400);
    } finally {
      await limit('"all"');
    }
  });

  it('numbers options added at the same time one after the other', async () => {
    const { id } = await draft();

    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => marble(id)));

    expect(answers.map((answer) => answer.statusCode)).toEqual([201, 201, 201, 201, 201]);
    const { options } = await read('manager', id);
    expect(options.map((option) => option.optionNo)).toEqual([1, 2, 3, 4, 5]);
  });

  it('does not name a company that is suspended on the project', async () => {
    const status = (value: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [IDS.client, value]);
    await status('suspended');
    try {
      const response = await create('manager');
      expect(response.statusCode, response.body).toBe(422);
    } finally {
      await status('active');
    }
  });
});

describe('the links of a decision', () => {
  const rfi = async () => {
    const response = await call('engineer', 'POST', '/rfis', {
      body: {
        subject: 'Floor finish',
        question: 'Which stone?',
        lang: 'en',
        disciplineCode: 'ARC',
        addressedOrganisationId: IDS.consultant,
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<RfiDetail>().id;
  };
  const link = (who: Person, id: string, linkedId: string, linkedKind = 'rfi') =>
    call(who, 'POST', `${BASE}/${id}/links`, {
      body: { linkedKind, linkedId, relation: 'raised_from' },
    });

  it('name a record the caller can read, once, and are removed again', async () => {
    const { id } = await draft();
    const source = await rfi();

    const linked = await link('manager', id, source);
    expect(linked.statusCode, linked.body).toBe(201);
    const [first] = linked.json<DecisionDetail>().links;
    expect(first).toMatchObject({ linkedKind: 'rfi', linkedId: source, relation: 'raised_from' });
    expect((await link('manager', id, source)).statusCode).toBe(422);

    const removed = await call('manager', 'DELETE', `${BASE}/${id}/links/${first?.id}`);
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json<DecisionDetail>().links).toEqual([]);
  });

  it('refuse a record of another company, and a kind that is never linked', async () => {
    const source = await rfi();
    const theirs = await draft('resident', {
      affectedOrganisationId: IDS.contractor,
      addressedOrganisationId: IDS.client,
    });

    const unreadable = await link('resident', theirs.id, source);
    expect(unreadable.statusCode, unreadable.body).toBe(422);
    expect(codeOf(unreadable)).toBe('REFERENCE_INVALID');
    const unknown = await link('resident', theirs.id, source, 'invoice');
    expect(codeOf(unknown)).toBe('DECISION_LINK_KIND_INVALID');
  });

  it('refuse a record outside the trade the person is limited to', async () => {
    const source = await rfi();
    await limit('["MEP"]');
    try {
      const { id } = await draft('manager', { disciplineCode: 'MEP' });

      const linked = await link('manager', id, source);
      expect(linked.statusCode, linked.body).toBe(422);
      expect(codeOf(linked)).toBe('REFERENCE_INVALID');
      const started = await create('manager', {
        disciplineCode: 'MEP',
        sourceKind: 'rfi',
        sourceRefId: source,
      });
      expect(codeOf(started)).toBe('REFERENCE_INVALID');
    } finally {
      await limit('"all"');
    }
  });

  it('also start a decision from a request for information the caller reads', async () => {
    const source = await rfi();

    const own = await create('manager', { sourceKind: 'rfi', sourceRefId: source });
    expect(own.statusCode, own.body).toBe(201);
    const blind = await create('resident', {
      sourceKind: 'rfi',
      sourceRefId: source,
      affectedOrganisationId: IDS.contractor,
      addressedOrganisationId: IDS.client,
    });
    expect(codeOf(blind)).toBe('REFERENCE_INVALID');
  });
});

describe('the files of a decision', () => {
  const upload = async (who: Person, recordId: string) => {
    const response = await call(who, 'POST', '/attachments', {
      body: {
        recordType: 'client_decision',
        recordId,
        filename: 'stone.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
      },
    });
    return response;
  };
  const uploaded = async (recordId: string) => {
    const response = await upload('manager', recordId);
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ attachment: { id: string } }>().attachment.id;
  };
  const role = (id: string, attachmentId: string, extra: Record<string, unknown> = {}) =>
    call('manager', 'POST', `${BASE}/${id}/files`, {
      body: { attachmentId, role: 'decision_support', containsPrices: false, ...extra },
    });

  it('are added by the company that asks, and by nobody else', async () => {
    const { id } = await draft();

    expect((await upload('manager', id)).statusCode).toBe(201);
    for (const who of OTHERS) expect((await upload(who, id)).statusCode, who).toBeGreaterThan(399);
  });

  it('are not added once the request has been sent', async () => {
    const { id } = await draft();
    await run(`update client_decisions set status = 'open' where id = $1`, [id]);

    const response = await upload('manager', id);

    expect(response.statusCode, response.body).toBeGreaterThan(399);
    expect(response.statusCode).toBeLessThan(500);
  });

  it('take a role once, and a priced file takes none', async () => {
    const { id } = await draft();
    const file = await uploaded(id);

    const priced = await role(id, file, { containsPrices: true });
    expect(priced.statusCode, priced.body).toBe(422);
    expect(codeOf(priced)).toBe('DECISION_ATTACHMENT_ROLE_NOT_ALLOWED');
    const given = await role(id, file);
    expect(given.statusCode, given.body).toBe(201);
    expect((await role(id, file)).statusCode).toBe(422);
    const [row] = given.json<DecisionDetail>().files;
    const removed = await call('manager', 'DELETE', `${BASE}/${id}/files/${row?.id}`);
    expect(removed.json<DecisionDetail>().files).toEqual([]);
  });

  it('name their option exactly when the role shows one, and leave with it', async () => {
    const { id } = await draft();
    const option = (await withOption(id)).options[0];
    const file = await uploaded(id);

    expect((await role(id, file, { role: 'option_image' })).statusCode).toBe(422);
    expect((await role(id, file, { optionId: option?.id })).statusCode).toBe(422);
    const stranger = await role(id, file, { role: 'option_image', optionId: randomUUID() });
    expect(codeOf(stranger)).toBe('REFERENCE_INVALID');
    const given = await role(id, file, { role: 'option_image', optionId: option?.id });
    expect(given.statusCode, given.body).toBe(201);

    const removed = await call('manager', 'DELETE', `${BASE}/${id}/options/${option?.id}`);
    expect(removed.json<DecisionDetail>().files).toEqual([]);
  });

  it('cannot be given a role, by any writer, for a file or an option of another decision', async () => {
    const mine = await draft();
    const other = await draft();
    const foreignFile = await uploaded(other.id);
    const [foreignOption] = (await withOption(other.id)).options;
    const insert = (attachmentId: string, optionId: string | null) =>
      run(
        `insert into client_decision_files
           (tenant_id, project_id, decision_id, attachment_id, role, option_id, created_by)
         select tenant_id, project_id, id, $2, 'decision_support', $3, created_by
           from client_decisions where id = $1`,
        [mine.id, attachmentId, optionId],
      );

    await expect(insert(foreignFile, null)).rejects.toThrow('client_decision_files_attachment_fk');
    await expect(insert(await uploaded(mine.id), foreignOption?.id ?? null)).rejects.toThrow(
      'client_decision_files_option_fk',
    );
  });

  it('refuse a file that hangs on another decision', async () => {
    const [one, two] = [await draft(), await draft()];
    const file = await uploaded(one.id);

    const response = await role(two.id, file);

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('REFERENCE_INVALID');
  });
});

describe('the log', () => {
  it('lists by due date, filters and pages', async () => {
    const late = await draft('manager', { dueDate: '2098-05-02', category: 'other' });
    const soon = await draft('manager', { dueDate: '2098-05-01', category: 'other' });

    const first = await call('manager', 'GET', `${BASE}?category=other&limit=1`);
    expect(first.statusCode, first.body).toBe(200);
    const page = first.json<DecisionListResponse>();
    expect(page.data.map((row) => row.id)).toEqual([soon.id]);
    expect(first.headers.link).toContain('rel="next"');

    const rest = await call(
      'manager',
      'GET',
      `${BASE}?category=other&limit=1&cursor=${encodeURIComponent(page.page.nextCursor ?? '')}`,
    );
    expect(rest.json<DecisionListResponse>().data.map((row) => row.id)).toEqual([late.id]);
    const mine = await call('manager', 'GET', `${BASE}?mine=true`);
    expect(mine.json<DecisionListResponse>().data).toEqual([]);
  });
});

describe('the companies a decision can name', () => {
  const ask = (who: Person) => call(who, 'GET', '/client-decision-parties');

  it('asks the owner side only, and lets a contractor name only its own chain', async () => {
    const response = await ask('manager');

    expect(response.statusCode, response.body).toBe(200);
    const { addressees, affected } = response.json<DecisionParties>();
    const ids = (list: DecisionParties['affected']) => list.map((row) => row.organisationId);
    expect(ids(addressees)).toContain(IDS.client);
    expect(ids(addressees)).not.toContain(IDS.consultant);
    expect(ids(affected)).toContain(IDS.contractor);
    expect(ids(affected)).not.toContain(IDS.client);
  });

  it('is refused to those who do not raise decisions', async () => {
    for (const who of ['engineer', 'checker', 'developer'] as const) {
      expect((await ask(who)).statusCode, who).toBe(403);
    }
  });

  it('offers another contractor its own company, not this one’s', async () => {
    const response = await ask('stranger');

    expect(response.statusCode, response.body).toBe(200);
    const ids = response.json<DecisionParties>().affected.map((row) => row.organisationId);
    expect(ids).not.toContain(IDS.contractor);
  });
});
