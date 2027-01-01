/**
 * Requests for information (M02-9a) over HTTP with real sessions: a contractor asks, the consultant
 * answers, and the client and a second contractor see nothing at all.
 */
import { randomUUID } from 'node:crypto';
import type { RfiDetail, RfiListResponse, RfiParties } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { appoint } from '../support/appoint.js';
import { backdate } from '../support/backdate.js';
import {
  call,
  DAY_MS,
  fixture,
  run,
  startStory,
  stopStory,
  type Person,
  type Sent,
} from './submittal-story.fixture.js';

const question = () => ({
  subject: 'Ceiling height clashes with the duct, corridor L7',
  question: 'The drawing shows 2700, the duct bottom is at 2650. Which one governs?',
  lang: 'en',
  disciplineCode: 'ARC',
  addressedOrganisationId: IDS.consultant,
});

type Verb = 'issue' | 'request-clarification' | 'reply' | 'answer' | 'close' | 'void' | 'reopen';
const BODIES: Partial<Record<Verb, object>> = {
  'request-clarification': { body: 'Which corridor: east or west?', lang: 'en' },
  reply: { body: 'The east one.', lang: 'en' },
  answer: { body: 'Keep 2700 and drop the duct.', lang: 'en', timeImpact: true },
  void: { reason: 'Raised twice.' },
  reopen: { body: 'The duct cannot be lowered there.', lang: 'en' },
};

beforeAll(async () => {
  await startStory();
  await appoint(fixture.postgres.adminPool, IDS.contractor, IDS.subcontractor);
});
afterAll(stopStory);

async function create(body: object = {}): Promise<string> {
  const response = await call('engineer', 'POST', '/rfis', { body: { ...question(), ...body } });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<RfiDetail>().id;
}

async function read(who: Person, id: string): Promise<RfiDetail> {
  const response = await call(who, 'GET', `/rfis/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function command(who: Person, id: string, verb: Verb, options: Sent = {}) {
  const version =
    options.version ?? (await read(who === 'developer' ? 'engineer' : who, id)).rowVersion;
  const body = options.body ?? BODIES[verb];
  return call(who, 'POST', `/rfis/${id}/${verb}`, {
    ...options,
    version,
    ...(body === undefined ? {} : { body }),
  });
}

async function done(who: Person, id: string, verb: Verb): Promise<RfiDetail> {
  const response = await command(who, id, verb);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiDetail>();
}

async function sent(body: object = {}): Promise<string> {
  const id = await create(body);
  await done('engineer', id, 'issue');
  return id;
}

const listed = async (who: Person, query = ''): Promise<string[]> => {
  const response = await call(who, 'GET', `/rfis${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<RfiListResponse>().data.map((rfi) => rfi.id);
};

const statusOf = async (who: Person, id: string) =>
  (await call(who, 'GET', `/rfis/${id}`)).statusCode;

const daysFromToday = (date: string | null): number =>
  Math.round((Date.parse(`${date ?? ''}T00:00:00Z`) - Date.now()) / 86_400_000);

describe('a draft', () => {
  it('is its company’s alone and has no number and no due date', async () => {
    const id = await create();

    expect(await read('engineer', id)).toMatchObject({
      state: 'draft',
      reference: null,
      dueDate: null,
      overdue: false,
      actions: ['edit', 'issue'],
    });
    for (const who of ['resident', 'developer', 'stranger'] as const) {
      expect(await statusOf(who, id), who).toBe(404);
      expect(await listed(who), who).not.toContain(id);
    }
  });

  it('is changed by its company on the version it read', async () => {
    const id = await create();
    const { rowVersion } = await read('engineer', id);

    const changed = await call('engineer', 'PATCH', `/rfis/${id}`, {
      body: { subject: 'Ceiling height, corridor L7' },
      version: rowVersion,
    });
    const stale = await call('engineer', 'PATCH', `/rfis/${id}`, {
      body: { subject: 'Something else' },
      version: rowVersion,
    });

    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<RfiDetail>().subject).toBe('Ceiling height, corridor L7');
    expect(stale.statusCode, stale.body).toBe(409);
  });

  it.each([
    ['subject', 'Extra cost of AED 5,000'],
    ['question', 'Can we claim AED 5,000 for this?'],
    ['blockedDescription', 'A loss of USD 900 a day'],
  ])('refuses an amount of money in the %s', async (field, value) => {
    const response = await call('engineer', 'POST', '/rfis', {
      body: { ...question(), [field]: value },
    });

    expect(response.statusCode, response.body).toBe(422);
  });

  it('refuses a company that asks itself, and a company not on the project', async () => {
    for (const addressedOrganisationId of [IDS.contractor, randomUUID()]) {
      const response = await call('engineer', 'POST', '/rfis', {
        body: { ...question(), addressedOrganisationId },
      });
      expect(response.statusCode, response.body).toBe(422);
    }
  });

  it('is created once for one idempotency key', async () => {
    const key = randomUUID();
    const first = await call('engineer', 'POST', '/rfis', { body: question(), key });
    const again = await call('engineer', 'POST', '/rfis', { body: question(), key });

    expect(again.json<RfiDetail>().id).toBe(first.json<RfiDetail>().id);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('is not the consultant’s or the client’s to make', async () => {
    for (const who of ['resident', 'developer'] as const) {
      const response = await call(who, 'POST', '/rfis', { body: question() });
      expect(response.statusCode, who).toBe(403);
    }
  });
});

describe('a request that is sent', () => {
  it('has a number and a due date seven days on, on a working day', async () => {
    const id = await sent();

    const rfi = await read('resident', id);

    expect(rfi.reference).toMatch(/^RFI-/);
    expect(rfi.state).toBe('open');
    expect(daysFromToday(rfi.dueDate)).toBeGreaterThanOrEqual(6);
    expect(daysFromToday(rfi.dueDate)).toBeLessThanOrEqual(10);
    expect([0, 6]).not.toContain(new Date(`${rfi.dueDate ?? ''}T00:00:00Z`).getUTCDay());
    expect(rfi.actions).toEqual(['requestClarification', 'answer']);
  });

  it('is read by the two companies and the client’s side, and by no other contractor', async () => {
    const id = await sent();

    for (const who of ['engineer', 'manager', 'resident', 'developer'] as const) {
      expect(await statusOf(who, id), who).toBe(200);
      expect(await listed(who), who).toContain(id);
    }
    expect(await statusOf('stranger', id)).toBe(404);
    expect(await listed('stranger')).not.toContain(id);
  });

  it('gives a reader nothing to do and nothing to write', async () => {
    const id = await sent();
    await done('resident', id, 'answer');

    const read_ = await read('developer', id);

    expect(read_).toMatchObject({ actions: [], costImpact: false, timeImpact: true });
    expect(read_.entries).toHaveLength(1);
    for (const set of [`due_on = null`, `updated_at = now()`, `state = 'closed'`]) {
      await expect(
        fixture.asParty(IDS.client, (tx) =>
          tx.execute(`update rfis set ${set} where id = '${id}'`),
        ),
        set,
      ).rejects.toThrow();
    }
  });

  it('names its companies and keeps where the question is', async () => {
    const id = await sent({
      place: 'L7 corridor, grid B-3',
      drawingRef: 'ARC-RCP-210 D',
      specSection: '09 51 00',
    });

    expect(await read('resident', id)).toMatchObject({
      ownerOrganisationName: expect.stringMatching(/./) as unknown,
      addressedOrganisationName: expect.stringMatching(/./) as unknown,
      subcontractorOrganisationName: null,
      place: 'L7 corridor, grid B-3',
      drawingRef: 'ARC-RCP-210 D',
      specSection: '09 51 00',
    });
  });

  it('may be asked to come sooner, never later', async () => {
    const soon = await read('engineer', await sent({ answerDays: 2 }));
    const later = await call('engineer', 'POST', '/rfis', {
      body: { ...question(), answerDays: 8 },
    });

    expect(daysFromToday(soon.dueDate)).toBeLessThanOrEqual(5);
    expect(later.statusCode).toBe(400);
  });

  it('is refused when the company asked has nobody who may answer', async () => {
    const id = await create({ addressedOrganisationId: IDS.client });

    const response = await command('engineer', id, 'issue');

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('engineer', id)).reference).toBeNull();
  });

  it('cannot be changed by either company, in the database too', async () => {
    const id = await sent();
    const { rowVersion } = await read('engineer', id);

    const patched = await call('engineer', 'PATCH', `/rfis/${id}`, {
      body: { subject: 'Another question' },
      version: rowVersion,
    });

    expect(patched.statusCode, patched.body).toBe(422);
    for (const [party, set] of [
      [IDS.consultant, `subject = 'Rewritten'`],
      [IDS.consultant, `state = 'closed'`],
      [IDS.contractor, `state = 'answered'`],
      [IDS.contractor, `due_on = due_on + 1`],
    ] as const) {
      await expect(
        fixture.asParty(party, (tx) => tx.execute(`update rfis set ${set} where id = '${id}'`)),
        `${party}: ${set}`,
      ).rejects.toThrow();
    }
  });
});

describe('a clarification', () => {
  it('stops the clock until the reply, which moves the due date by the days it stood', async () => {
    const id = await sent();
    const before = await read('engineer', id);

    const asked = await done('resident', id, 'request-clarification');
    await backdate(
      fixture.postgres.adminPool,
      `update rfis set clarification_asked_at = now() - interval '3 days',
         due_on = current_date - 1 where id = $1`,
      [id],
    );
    const waiting = await read('engineer', id);
    const managers = await read('manager', id);
    const replied = await done('engineer', id, 'reply');

    expect(asked.state).toBe('clarification_requested');
    expect(waiting).toMatchObject({ overdue: false, actions: ['reply'] });
    expect(managers.actions).toEqual(['reply', 'void']);
    expect(replied).toMatchObject({ state: 'open', pausedDays: 3 });
    // The day that was set above, plus the three days of the pause, on a working day.
    expect(daysFromToday(replied.dueDate)).toBeGreaterThanOrEqual(1);
    expect(daysFromToday(replied.dueDate)).toBeLessThan(daysFromToday(before.dueDate));
    expect(replied.entries.map((entry) => entry.kind)).toEqual(['clarification', 'reply']);
  });

  it('is asked once', async () => {
    const id = await sent();
    await done('resident', id, 'request-clarification');
    await done('engineer', id, 'reply');

    const again = await command('resident', id, 'request-clarification');

    expect(again.statusCode, again.body).toBe(422);
    expect((await read('resident', id)).actions).toEqual(['answer']);
  });
});

describe('an answer', () => {
  it('is recorded by the company asked, and closed by the company that asked', async () => {
    const id = await sent();

    const answered = await done('resident', id, 'answer');
    const closed = await done('manager', id, 'close');

    expect(answered).toMatchObject({ state: 'answered', costImpact: false, timeImpact: true });
    expect(answered.entries).toMatchObject([
      { kind: 'answer', organisationId: IDS.consultant, body: 'Keep 2700 and drop the duct.' },
    ]);
    expect(closed).toMatchObject({ state: 'closed', actions: [], overdue: false });
    expect((await read('resident', id)).state).toBe('closed');
  });

  it('is nobody else’s to give or to accept', async () => {
    const id = await sent();
    const { rowVersion } = await read('engineer', id);
    const tried = async (who: Person, verb: Verb) =>
      (await command(who, id, verb, { version: rowVersion })).statusCode;

    expect(await tried('engineer', 'answer')).toBe(403);
    expect(await tried('stranger', 'answer')).toBeGreaterThanOrEqual(403);
    expect(await tried('developer', 'answer')).toBeGreaterThanOrEqual(403);
    expect(await tried('resident', 'close')).toBe(403);
    expect(await tried('resident', 'void')).toBe(403);
    expect((await read('engineer', id)).state).toBe('open');
  });

  it('cannot be accepted before it exists', async () => {
    const id = await sent();

    const response = await command('manager', id, 'close');

    expect(response.statusCode, response.body).toBe(422);
  });

  it('refuses an amount of money', async () => {
    const id = await sent();

    const response = await command('resident', id, 'answer', {
      body: { body: 'Proceed, at AED 2,000 extra.', lang: 'en' },
    });

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('resident', id)).state).toBe('open');
  });

  it('or a withdrawal wins, never both', async () => {
    const id = await sent();
    const { rowVersion } = await read('engineer', id);

    const both = await Promise.all([
      command('resident', id, 'answer', { version: rowVersion }),
      command('manager', id, 'void', { version: rowVersion }),
    ]);

    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect((await read('resident', id)).entries.length).toBe(both[0].statusCode === 200 ? 1 : 0);
  });

  it('given twice at the same moment is recorded once', async () => {
    const id = await sent();
    const { rowVersion } = await read('resident', id);
    // The row is held from outside until both requests wait for it, so they truly run together.
    const holder = await fixture.postgres.adminPool.connect();
    let both: ReturnType<typeof command>[];
    try {
      await holder.query('begin');
      await holder.query('select 1 from rfis where id = $1 for update', [id]);
      both = [1, 2].map(() => command('resident', id, 'answer', { version: rowVersion }));
      await vi.waitFor(
        async () => {
          const waiting = await run(
            `select 1 from pg_stat_activity where wait_event_type = 'Lock'
               and datname = current_database()`,
            [],
          );
          expect(waiting.rowCount).toBeGreaterThanOrEqual(2);
        },
        { timeout: 10_000 },
      );
      await holder.query('commit');
    } finally {
      holder.release();
    }

    const statuses = (await Promise.all(both)).map((response) => response.statusCode);

    expect(statuses.sort()).toEqual([200, 409]);
    expect((await read('resident', id)).entries).toHaveLength(1);
  });

  it('is not replayed to who has lost the right to give it', async () => {
    const id = await sent();
    const { rowVersion } = await read('resident', id);
    const options = { key: randomUUID(), version: rowVersion };
    await command('resident', id, 'answer', options);
    const limitTo = (disciplines: string | string[]) =>
      run(
        `update project_member_roles set abac_conditions = $1
          where project_member_id in (select m.id from project_members m
            join users u on u.id = m.user_id where u.display_name = 'resident')`,
        [JSON.stringify({ disciplines, locations: 'all' })],
      );
    await limitTo(['MEP']);

    const again = await command('resident', id, 'answer', options).finally(() => limitTo('all'));

    expect(again.statusCode, again.body).toBeGreaterThanOrEqual(403);
    expect(again.body).not.toContain('Keep 2700');
  });

  it('is replayed, not repeated, for one key', async () => {
    const id = await sent();
    const { rowVersion } = await read('resident', id);
    const options = { key: randomUUID(), version: rowVersion };

    await command('resident', id, 'answer', options);
    const again = await command('resident', id, 'answer', options);

    expect(again.statusCode, again.body).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((await read('resident', id)).entries).toHaveLength(1);
  });
});

describe('an answer that is sent back', () => {
  async function answered(): Promise<string> {
    const id = await sent();
    await done('resident', id, 'request-clarification');
    await done('engineer', id, 'reply');
    await done('resident', id, 'answer');
    return id;
  }

  it('opens the request again with a new due date, and keeps the first answer', async () => {
    const id = await answered();
    await backdate(
      fixture.postgres.adminPool,
      `update rfis set due_on = current_date - 30 where id = $1`,
      [id],
    );

    const again = await done('manager', id, 'reopen');

    expect(again).toMatchObject({
      state: 'open',
      costImpact: null,
      timeImpact: null,
      answeredAt: null,
      pausedDays: 0,
      overdue: false,
    });
    expect(daysFromToday(again.dueDate)).toBeGreaterThanOrEqual(6);
    expect(again.entries.map((entry) => entry.kind)).toEqual([
      'clarification',
      'reply',
      'answer',
      'rejection',
    ]);
    expect(again.entries[2]).toMatchObject({ costImpact: false, timeImpact: true });
    expect(again.entries[3]).toMatchObject({ costImpact: null, timeImpact: null });
  });

  it('can be answered a second time, with a clarification again if needed', async () => {
    const id = await answered();
    await done('manager', id, 'reopen');

    expect((await read('resident', id)).actions).toEqual(['requestClarification', 'answer']);
    await done('resident', id, 'request-clarification');
    await done('engineer', id, 'reply');
    const second = await done('resident', id, 'answer');

    expect(second.entries.filter((entry) => entry.kind === 'answer')).toHaveLength(2);
    expect((await done('manager', id, 'close')).state).toBe('closed');
  });

  it('is for the company that asked, by one who holds the right, before it is closed', async () => {
    const id = await answered();
    const { rowVersion } = await read('engineer', id);
    const tried = async (who: Person) =>
      (await command(who, id, 'reopen', { version: rowVersion })).statusCode;

    expect(await tried('resident')).toBe(403);
    expect(await tried('developer')).toBe(403);
    expect(await tried('stranger')).toBeGreaterThanOrEqual(403);
    expect((await read('manager', id)).actions).toContain('reopen');
    await done('manager', id, 'close');
    expect((await command('manager', id, 'reopen')).statusCode).toBe(422);
  });

  it('needs a reason without an amount', async () => {
    const id = await answered();

    for (const [body, status] of [
      [{ lang: 'en' }, 400],
      [{ body: 'We lose AED 9,000.', lang: 'en' }, 422],
    ] as const) {
      const response = await command('manager', id, 'reopen', { body });
      expect(response.statusCode, response.body).toBe(status);
    }
    expect((await read('manager', id)).state).toBe('answered');
  });
});

describe('what waits for a company', () => {
  const waiting = (who: Person) => listed(who, '?filter%5BwaitingOn%5D=me');

  it('moves from the company asked to the company that asked', async () => {
    const id = await sent();
    expect(await waiting('resident')).toContain(id);
    expect(await waiting('engineer')).not.toContain(id);

    await done('resident', id, 'answer');

    expect(await waiting('resident')).not.toContain(id);
    expect(await waiting('engineer')).toContain(id);
    expect(await waiting('developer')).toEqual([]);
  });
});

describe('the companies a request can name', () => {
  const parties = async (who: Person) => {
    const response = await call(who, 'GET', '/rfi-parties');
    return { status: response.statusCode, body: response.json<RfiParties>() };
  };

  it('are those one may ask and those one may ask for, for the company that asks', async () => {
    const { status, body } = await parties('engineer');

    expect(status).toBe(200);
    const asked = body.addressees.map((party) => party.organisationId);
    expect(asked).toContain(IDS.consultant);
    expect(asked).not.toContain(IDS.contractor);
    expect(body.subcontractors.map((party) => party.organisationId)).toContain(IDS.subcontractor);
  });

  it('are not listed for one who cannot raise a request', async () => {
    for (const who of ['resident', 'developer'] as const) {
      expect((await parties(who)).status, who).toBe(403);
    }
  });

  it('does not name a subcontractor another company appointed', async () => {
    const theirs = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Another company’s joinery', '{domestic_subcontractor}')`,
      [theirs, IDS.tenantA],
    );
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
         access_mode)
       values ($1, $2, $3, 'domestic_subcontractor', 'active', 'record_only')`,
      [IDS.tenantA, IDS.projectA1, theirs],
    );
    await appoint(fixture.postgres.adminPool, IDS.consultant, theirs);

    const parties = await call('engineer', 'GET', '/rfi-parties');
    const named = await call('engineer', 'POST', '/rfis', {
      body: { ...question(), subcontractorOrganisationId: theirs },
    });

    expect(parties.json<RfiParties>().subcontractors.map((p) => p.organisationId)).toEqual([
      IDS.subcontractor,
    ]);
    expect(named.statusCode, named.body).toBe(422);
  });

  it('names a subcontractor only when the company asking appointed it', async () => {
    const other = await run(
      `select organisation_id from participants where project_id = $1
        and organisation_id not in ($2, $3)`,
      [IDS.projectA1, IDS.contractor, IDS.subcontractor],
    );
    const refused = (other.rows as { organisation_id: string }[]).map((row) => row.organisation_id);
    expect(refused).toContain(IDS.client);
    for (const organisationId of refused) {
      const response = await call('engineer', 'POST', '/rfis', {
        body: { ...question(), subcontractorOrganisationId: organisationId },
      });
      expect(response.statusCode, `${organisationId}: ${response.body}`).toBe(422);
    }

    const id = await create({ subcontractorOrganisationId: IDS.subcontractor });
    expect((await read('engineer', id)).subcontractorOrganisationId).toBe(IDS.subcontractor);
  });
});

describe('an unanswered request', () => {
  it('is withdrawn by its company with a reason, and keeps its number', async () => {
    const id = await sent();

    const voided = await done('manager', id, 'void');

    expect(voided).toMatchObject({ state: 'voided', voidReason: 'Raised twice.', actions: [] });
    expect(voided.reference).toMatch(/^RFI-/);
  });

  it('is not withdrawn with an amount in the reason', async () => {
    const id = await sent();

    const response = await command('manager', id, 'void', {
      body: { reason: 'Priced at AED 4,000 elsewhere.' },
    });

    expect(response.statusCode, response.body).toBe(422);
    expect((await read('manager', id)).state).toBe('open');
  });

  it('is overdue once its day has passed, and the log can show only those', async () => {
    const late = await sent();
    const fine = await sent();
    await backdate(
      fixture.postgres.adminPool,
      `update rfis set due_on = current_date - 2 where id = $1`,
      [late],
    );

    expect((await read('resident', late)).overdue).toBe(true);
    const overdue = await listed('resident', '?filter%5Boverdue%5D=true');
    expect(overdue).toContain(late);
    expect(overdue).not.toContain(fine);
  });
});

/** What a company can do to a request with its own database scope, past every route. */
describe('the database, past the routes', () => {
  const as = (party: string, text: string) => fixture.asParty(party, (tx) => tx.execute(text));
  const refused = (party: string, text: string, label = text) =>
    expect(as(party, text), label).rejects.toMatchObject({ cause: { code: '23514' } });
  const set = (party: string, id: string, columns: string) =>
    refused(party, `update rfis set ${columns} where id = '${id}'`, `${party}: ${columns}`);
  const insertEntry = (id: string, kind: string, party: string, more = ['', '']) =>
    `insert into rfi_entries (tenant_id, project_id, rfi_id, kind, body, lang, org_id, created_by${more[0]})
     select tenant_id, project_id, id, '${kind}', 'Words.', 'en', '${party}', created_by${more[1]}
       from rfis where id = '${id}'`;

  const OF_A_MOVE = [
    `due_on = due_on + 7`,
    `paused_days = 5`,
    `clarification_asked_at = now()`,
    `cost_impact = true`,
    `time_impact = true`,
    `void_reason = 'Raised twice.'`,
    `answered_at = now()`,
    `closed_at = now()`,
  ];
  const NEVER = [`created_by = '${randomUUID()}'`, `created_at = now() - interval '9 days'`];

  it('keeps what only a move may change, from both companies', async () => {
    const id = await sent();

    for (const party of [IDS.consultant, IDS.contractor]) {
      for (const columns of [...OF_A_MOVE, ...NEVER]) await set(party, id, columns);
    }
  });

  it('keeps the same on a draft', async () => {
    const id = await create();

    for (const columns of [...OF_A_MOVE.slice(1), ...NEVER]) await set(IDS.contractor, id, columns);
  });

  it('lets a move change what belongs to it, and nothing that belongs to another', async () => {
    const id = await sent();
    const answer = `state = 'answered', answered_at = now(), cost_impact = false, time_impact = false`;
    for (const extra of [`due_on = due_on + 7`, `closed_at = now()`, `void_reason = 'x'`]) {
      await set(IDS.consultant, id, `${answer}, ${extra}`);
    }
    await set(
      IDS.consultant,
      id,
      `state = 'clarification_requested',
      clarification_asked_at = now(), due_on = due_on + 7`,
    );
    await set(IDS.contractor, id, `state = 'voided', void_reason = 'x', time_impact = true`);

    await done('resident', id, 'answer');
    await set(IDS.contractor, id, `state = 'closed', closed_at = now(), cost_impact = true`);
    await set(IDS.consultant, id, `cost_impact = true`);
  });

  it('opens an answered request again only for the company that asked, and clears it', async () => {
    const id = await sent();
    await done('resident', id, 'answer');
    const cleared = `state = 'open', cost_impact = null, time_impact = null, answered_at = null`;

    await set(IDS.consultant, id, cleared);
    await set(IDS.contractor, id, `state = 'open'`);
    await refused(IDS.consultant, insertEntry(id, 'rejection', IDS.consultant));
    await set(IDS.contractor, id, `${cleared}, closed_at = now()`);
  });

  it('takes an entry only from the company whose turn it is', async () => {
    const id = await sent();
    const wrong = async (party: string, kind: string) =>
      refused(party, insertEntry(id, kind, party), `${kind} by ${party}`);

    await wrong(IDS.contractor, 'answer');
    await wrong(IDS.contractor, 'clarification');
    await wrong(IDS.contractor, 'reply');
    await wrong(IDS.consultant, 'reply');

    await done('resident', id, 'request-clarification');
    await wrong(IDS.consultant, 'answer');
    await wrong(IDS.consultant, 'clarification');
    await wrong(IDS.consultant, 'reply');
    await wrong(IDS.contractor, 'answer');
  });

  it.each(['draft', 'answered', 'closed', 'voided'])('takes no entry while %s', async (state) => {
    const id = state === 'draft' ? await create() : await sent();
    if (state === 'voided') await done('manager', id, 'void');
    if (state === 'answered' || state === 'closed') await done('resident', id, 'answer');
    if (state === 'closed') await done('manager', id, 'close');

    for (const party of state === 'draft' ? [IDS.contractor] : [IDS.contractor, IDS.consultant]) {
      for (const kind of ['clarification', 'reply', 'answer', 'rejection']) {
        if (kind === 'rejection' && state === 'answered' && party === IDS.contractor) continue;
        await refused(party, insertEntry(id, kind, party), `${kind} by ${party}`);
      }
    }
  });

  it('dates an entry itself', async () => {
    const id = await sent();

    await as(
      IDS.consultant,
      insertEntry(id, 'answer', IDS.consultant, [', created_at', `, '2000-01-01'`]),
    );

    const stored = await run(`select created_at from rfi_entries where rfi_id = $1`, [id]);
    const [row] = stored.rows as { created_at: Date }[];
    expect(Math.abs(Date.now() - (row?.created_at.getTime() ?? 0))).toBeLessThan(DAY_MS);
  });
});
