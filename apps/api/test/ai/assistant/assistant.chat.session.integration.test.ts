/**
 * Asking the assistant with real sessions: what each company is shown comes from its own rights,
 * and a conversation is read by the person who held it and nobody else.
 */
import { randomUUID } from 'node:crypto';
import { ASSISTANT_STATEMENT_VERSION, type AssistantTurnResponse } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeModelAdapter } from '../../../src/modules/assistant/model/fake-model.adapter.js';
import { AssistantModelSource } from '../../../src/modules/assistant/model/model-source.js';
import { MODULE_SWITCHES } from '../../../src/platform/modules/module-switches.token.js';
import { switchesWithOff } from '../../support/module-switches.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';
import { type Person, seatsOn } from '../../support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/assistant`;

const MODEL = new FakeModelAdapter(
  [
    { match: /blocker/i, calls: [{ name: 'list_blockers' }] },
    { match: /request/i, calls: [{ name: 'list_rfis' }] },
    { match: /submittal/i, calls: [{ name: 'list_submittals' }] },
    { match: /inspection/i, calls: [{ name: 'list_inspections' }] },
    { match: /progress/i, calls: [{ name: 'progress_overview' }] },
  ],
  { input: 5, output: 25 },
);

let fixture: MigratedPostgres;
let app: StartedAuthApp;
let asker: Person;
let colleague: Person;
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const count = async (table: string): Promise<number> =>
  (await fixture.adminPool.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]
    ?.n ?? 0;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  asker = await people.seat(PROJECT);
  colleague = await people.colleague(PROJECT, asker, 'project_manager');
  stranger = await people.seat(PROJECT);
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, asker.userId],
  );
  await run(
    `insert into ai_feature_settings
       (tenant_id, feature, enabled, monthly_budget_micro_usd, accepted_by, accepted_at,
        statement_version)
     values ($1, 'assistant', true, 150000000, $2, now(), $3)`,
    [TENANT, asker.userId, ASSISTANT_STATEMENT_VERSION],
  );
  app = await startAuthApp(
    { AI_CLIENT_SECTOR: 'commercial' },
    undefined,
    fixture.createAppDatabase(4),
  );
  app.app.get(AssistantModelSource).use(MODEL);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

beforeEach(async () => {
  await run(`delete from assistant_conversations`);
  await run(`delete from ai_budget_reservations`);
  await run(`update ai_feature_settings set enabled = true, retention_days = 30`);
  app.app.get(AssistantModelSource).use(MODEL);
});

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

const write = { 'x-pm-csrf': '1', origin: ORIGIN };

const send = (
  browser: Browser,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
  headers: Record<string, string> = {},
) => browser.request(method, url, { ...write, ...headers }, undefined, payload);

const askRaw = (browser: Browser, body: object, key: string = randomUUID()) =>
  send(browser, 'POST', `${BASE}/turns`, body, { 'idempotency-key': `"${key}"` });

async function ask(person: Person, question: string, more: object = {}) {
  const answered = await askRaw(await signedIn(person), { question, ...more });
  expect(answered.statusCode, answered.body).toBe(201);
  return answered.json<AssistantTurnResponse>();
}

const recordsOf = (turn: AssistantTurnResponse) =>
  (turn.answer?.parts ?? []).flatMap((part) => (part.kind === 'records' ? part.records : []));

async function raiseBlocker(person: Person, title: string): Promise<void> {
  const created = await send(
    await signedIn(person),
    'POST',
    `/api/v1/projects/${PROJECT}/blockers`,
    {
      clientId: randomUUID(),
      blockedOrgId: person.organisationId,
      blockingOrgId: asker.organisationId,
      reasonCategory: 'preceding_work',
      titleEn: title,
      locationId: LOCATION,
      neededBy: '2099-01-01',
      impactLevel: 'high',
      source: { kind: 'manual' },
    },
    { 'idempotency-key': `"${randomUUID()}"` },
  );
  expect(created.statusCode, created.body).toBe(201);
}

describe('asking with a session', () => {
  it('answers from the register, with the reference and the page of each record', async () => {
    await raiseBlocker(stranger, 'Ceiling not ready');

    const turn = await ask(asker, 'Which blockers are open?');

    expect(turn.status).toBe('done');
    const [blocker] = recordsOf(turn);
    expect(blocker).toMatchObject({ recordType: 'blocker', title: 'Ceiling not ready' });
    expect(blocker?.path).toBe(`/projects/${PROJECT}/blockers/${blocker?.recordId}`);
  });

  it.each(['requests', 'submittals', 'inspections'])(
    'says that nothing is recorded when the register of %s is empty',
    async (register) => {
      const turn = await ask(asker, `Any ${register}?`);

      expect(turn.answer?.parts.map((part) => part.kind)).toEqual(['nothing_recorded']);
    },
  );

  it('reads nothing of a module the installation has switched off', async () => {
    await raiseBlocker(stranger, 'Kept out of the answer');
    const withOff = await startAuthApp(
      { AI_CLIENT_SECTOR: 'commercial' },
      undefined,
      fixture.createAppDatabase(2),
      [],
      (builder) => {
        builder.overrideProvider(MODULE_SWITCHES).useValue(switchesWithOff('blockers'));
      },
    );
    withOff.app.get(AssistantModelSource).use(MODEL);
    const browser = new Browser(withOff);
    await browser.signIn(asker.subject);

    const answered = await askRaw(browser, { question: 'Which blockers are open?' });

    expect(answered.statusCode, answered.body).toBe(201);
    const turn = answered.json<AssistantTurnResponse>();
    expect(recordsOf(turn)).toEqual([]);
    // Not "nothing recorded" either: nothing was looked at.
    expect(turn.answer?.parts).toMatchObject([{ kind: 'notice', code: 'dont_know' }]);
  });

  it('says that it does not know a question no tool answers', async () => {
    const turn = await ask(asker, 'What is the weather on Mars?');

    expect(turn.answer?.parts).toMatchObject([{ kind: 'notice', code: 'not_available' }]);
  });

  it('refuses a person without a sign-in', async () => {
    const refused = await askRaw(new Browser(app), { question: 'Blockers?' });

    expect(refused.statusCode).toBe(401);
  });

  it('asks once for one key, and refuses the key for another question', async () => {
    const browser = await signedIn(asker);
    const key = randomUUID();

    const first = await askRaw(browser, { question: 'Blockers?' }, key);
    const again = await askRaw(browser, { question: 'Blockers?' }, key);
    const other = await askRaw(browser, { question: 'Requests?' }, key);

    expect(again.json()).toEqual(first.json());
    expect(other.statusCode, other.body).toBe(409);
    expect(await count('assistant_turns')).toBe(1);
  });

  it('continues a conversation of the asker', async () => {
    const first = await ask(asker, 'Blockers?');

    const second = await ask(asker, 'Requests?', { conversationId: first.conversationId });

    expect(second.conversationId).toBe(first.conversationId);
    expect(await count('assistant_conversations')).toBe(1);
  });

  it('refuses the sixty-first question of an hour and says when to come back', async () => {
    const first = await ask(asker, 'Blockers?');
    await run(
      `insert into ai_budget_reservations
         (tenant_id, turn_id, asked_by, period_id, amount_micro_usd, state, expires_at)
       select tenant_id, gen_random_uuid(), asked_by, period_id, amount_micro_usd, 'released', now()
         from ai_budget_reservations, generate_series(1, 59)`,
    );

    const refused = await askRaw(await signedIn(asker), {
      question: 'Blockers?',
      conversationId: first.conversationId,
    });

    expect(refused.statusCode, refused.body).toBe(429);
    expect(refused.headers['retry-after']).toBe('600');
    // Deleting the conversation does not give the questions back.
    await send(await signedIn(asker), 'DELETE', `${BASE}/conversations`);
    expect((await askRaw(await signedIn(asker), { question: 'Blockers?' })).statusCode).toBe(429);
  });

  it('leaves nothing behind when the month’s budget is used up', async () => {
    await run(`update ai_budget_periods set limit_micro_usd = spent_micro_usd`);

    const refused = await askRaw(await signedIn(asker), { question: 'Blockers?' });

    expect(refused.json()).toMatchObject({ code: 'ASSISTANT_BUDGET_EXHAUSTED' });
    expect(await count('assistant_conversations')).toBe(0);
    await run(`update ai_budget_periods set limit_micro_usd = 150000000`);
  });

  it('refuses while the assistant is switched off, and says so in the status', async () => {
    await run(`update ai_feature_settings set enabled = false`);
    const browser = await signedIn(asker);

    const refused = await askRaw(browser, { question: 'Blockers?' });

    expect(refused.json()).toMatchObject({ code: 'ASSISTANT_NOT_ENABLED' });
    const status = await browser.request('GET', `${BASE}/status`);
    expect(status.json()).toEqual({ available: false, reason: 'not_enabled', retentionDays: 30 });
  });

  it('refuses when the installation has no model', async () => {
    app.app.get(AssistantModelSource).use(null);
    const browser = await signedIn(asker);

    const status = await browser.request('GET', `${BASE}/status`);
    const refused = await askRaw(browser, { question: 'Blockers?' });

    expect(status.json()).toMatchObject({ available: false, reason: 'no_model' });
    expect(refused.statusCode).toBe(422);
  });

  const leaveRunning = (turnId: string, minutesAgo: number) =>
    run(
      `update assistant_turns
          set status = 'running', answer = null, created_at = now() - make_interval(mins => $2)
        where id = $1`,
      [turnId, minutesAgo],
    );

  it('takes one question at a time', async () => {
    const first = await ask(asker, 'Blockers?');
    await leaveRunning(first.turnId, 0);

    const refused = await askRaw(await signedIn(asker), { question: 'Requests?' });

    expect(refused.json()).toMatchObject({ code: 'ASSISTANT_TURN_IN_PROGRESS' });
    expect(await count('assistant_conversations')).toBe(1);
  });

  it('gives up a turn that a crash left running', async () => {
    const first = await ask(asker, 'Blockers?');
    await leaveRunning(first.turnId, 10);

    const next = await ask(asker, 'Requests?');

    expect(next.status).toBe('done');
    const { rows } = await fixture.adminPool.query<{ status: string }>(
      `select status from assistant_turns where id = $1`,
      [first.turnId],
    );
    expect(rows[0]?.status).toBe('unavailable');
  });

  it('is not held up by a turn left running on another project of the same person', async () => {
    const other = randomUUID();
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Mall', 'MLL')`, [
      other,
      TENANT,
    ]);
    await seatsOn(run, TENANT).alsoSeat(asker, other);
    const there = await send(
      await signedIn(asker),
      'POST',
      `/api/v1/projects/${other}/assistant/turns`,
      { question: 'Blockers?' },
      { 'idempotency-key': `"${randomUUID()}"` },
    );
    expect(there.statusCode, there.body).toBe(201);
    await leaveRunning(there.json<AssistantTurnResponse>().turnId, 10);

    const here = await ask(asker, 'Requests?');

    expect(here.status).toBe('done');
  });

  it('is not held up by a turn left running from an earlier seat on the project', async () => {
    const first = await ask(asker, 'Blockers?');
    await leaveRunning(first.turnId, 10);
    await run(`update assistant_turns set owner_participant_id = $2 where id = $1`, [
      first.turnId,
      randomUUID(),
    ]);

    const next = await ask(asker, 'Requests?');

    expect(next.status).toBe('done');
  });

  it('frees the key of a question that was refused inside a conversation', async () => {
    const first = await ask(asker, 'Blockers?');
    const browser = await signedIn(asker);
    const key = randomUUID();
    const body = { question: 'Requests?', conversationId: first.conversationId };
    await run(`update ai_budget_periods set limit_micro_usd = spent_micro_usd`);
    const refused = await askRaw(browser, body, key);
    await run(`update ai_budget_periods set limit_micro_usd = 150000000`);

    const again = await askRaw(browser, body, key);
    const conversation = await browser.request(
      'GET',
      `${BASE}/conversations/${first.conversationId}`,
    );

    expect(refused.json()).toMatchObject({ code: 'ASSISTANT_BUDGET_EXHAUSTED' });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json()).toMatchObject({ status: 'done' });
    expect(
      conversation.json<{ turns: AssistantTurnResponse[] }>().turns.map((turn) => turn.question),
    ).toEqual(['Blockers?', 'Requests?']);
  });

  it('keeps nothing when the retention is zero', async () => {
    await run(`update ai_feature_settings set retention_days = 0`);

    const turn = await ask(asker, 'Blockers?');

    expect(turn.status).toBe('done');
    expect(await count('assistant_conversations')).toBe(0);
    expect(await count('assistant_turns')).toBe(0);
  });

  it('records the turn in the audit log, which keeps no words of it', async () => {
    const turn = await ask(asker, 'Which blockers hold the marble?');

    const { rows } = await fixture.adminPool.query<{ event: string }>(
      `select row_to_json(audit_event)::text as event from audit_event
        where action = 'assistant.turn.completed' and record_id = $1`,
      [turn.turnId],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.event).not.toContain('marble');
  });
});

describe('each party asks (RULINGS 15: a role limited to a trade asks too)', () => {
  it.each([
    ['developer', 'developer_representative'],
    ['lead_consultant', 'resident_engineer'],
    ['main_contractor', 'project_manager'],
  ])('answers the %s', async (partyType, role) => {
    const person = await seatsOn(run, TENANT).seat(PROJECT);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    // The consultant is limited to one trade, as an engineer on site usually is.
    const limits =
      role === 'resident_engineer'
        ? '{"disciplines":["STR"],"locations":"all"}'
        : '{"disciplines":"all","locations":"all"}';
    await run(
      `update project_member_roles set abac_conditions = $2, role_key = $3
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [person.participantId, limits, role],
    );
    const browser = await signedIn(person);

    const status = await browser.request('GET', `${BASE}/status`);
    const turn = await ask(person, 'Which requests are open?');
    const listed = await browser.request('GET', `${BASE}/conversations`);

    expect(status.statusCode, status.body).toBe(200);
    expect(turn.status).toBe('done');
    expect(turn.answer?.parts.length).toBeGreaterThan(0);
    expect(listed.statusCode, listed.body).toBe(200);
  });
});

describe('progress is read only by whom the progress screen answers', () => {
  it('says that nothing is recorded to a person of the whole project', async () => {
    const turn = await ask(asker, 'How is progress?');

    expect(turn.answer?.parts.map((part) => part.kind)).toEqual(['nothing_recorded']);
  });

  it('does not offer it to a person limited to a trade, as the screen refuses them', async () => {
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, asker, 'project_manager');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":["STR"],"locations":"all"}'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    const refused = await (
      await signedIn(limited)
    ).request('GET', `/api/v1/projects/${PROJECT}/progress/overview`);

    const turn = await ask(limited, 'How is progress?');

    expect(refused.statusCode).not.toBe(200);
    expect(turn.answer?.parts).toMatchObject([{ kind: 'notice', code: 'dont_know' }]);
  });
});

/** An issued minute the asker's company may read, naming somebody who has no account. */
async function minutesNaming(person: Person, attendee: string): Promise<void> {
  const minutesId = randomUUID();
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    // The meeting behind the minute is not this test's subject.
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into meeting_minutes (id, tenant_id, project_id, owner_org_id, meeting_id,
         version_no, meeting_ref, held_on, issued_by)
       values ($1, $2, $3, $4, $5, 1, 'MOM-1', '2026-12-01', $6)`,
      [minutesId, TENANT, PROJECT, person.organisationId, randomUUID(), person.userId],
    );
    await client.query(
      `insert into meeting_minute_attendees (id, tenant_id, project_id, owner_org_id, minutes_id,
         organisation_id, person_name, attendance)
       values ($1, $2, $3, $4, $5, $4, $6, 'present')`,
      [randomUUID(), TENANT, PROJECT, person.organisationId, minutesId, attendee],
    );
    await client.query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       values ($1, $2, 'meeting_minutes', $3, $4, 'originator', $4)`,
      [TENANT, PROJECT, minutesId, person.organisationId],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

describe('what an outside model would be told to remove', () => {
  it('names the people of the minutes the asker may read, account or not', async () => {
    await minutesNaming(asker, 'Yousef Visitor');
    const complete = vi.spyOn(MODEL, 'complete');
    try {
      await ask(asker, 'What is blocked on site?');

      expect(complete.mock.calls[0]?.[0].personNames).toContain('Yousef Visitor');
    } finally {
      complete.mockRestore();
    }
  });

  it('names every account of the installation, other companies included', async () => {
    const complete = vi.spyOn(MODEL, 'complete');
    try {
      await ask(asker, 'What is blocked on site?');

      const names = complete.mock.calls[0]?.[0].personNames;
      expect(names).toContain('Person');
      expect(names?.length).toBeGreaterThan(2);
    } finally {
      complete.mockRestore();
    }
  });
});

describe('a conversation is the asker’s alone', () => {
  it.each([
    ['a colleague of the same company', () => colleague],
    ['another company of the project', () => stranger],
  ])('is not there for %s', async (_who, other) => {
    const turn = await ask(asker, 'Blockers?');
    const browser = await signedIn(other());
    const conversation = `${BASE}/conversations/${turn.conversationId}`;

    const listed = await browser.request('GET', `${BASE}/conversations`);
    const read = await browser.request('GET', conversation);
    const renamed = await send(
      browser,
      'PATCH',
      conversation,
      { title: 'x' },
      { 'if-match': '"1"' },
    );
    const rated = await send(browser, 'PUT', `${BASE}/turns/${turn.turnId}/feedback`, {
      verdict: 'wrong',
    });
    const continued = await askRaw(browser, {
      question: 'Blockers?',
      conversationId: turn.conversationId,
    });
    const deleted = await send(browser, 'DELETE', conversation);
    const cleared = await send(browser, 'DELETE', `${BASE}/conversations`);

    expect(listed.json()).toEqual({ items: [] });
    expect([read, renamed, rated, deleted].map((r) => r.statusCode)).toEqual([404, 404, 404, 404]);
    expect(continued.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(cleared.json()).toEqual({ deleted: 0 });
    expect(await count('assistant_conversations')).toBe(1);
  });

  it('is read, renamed, rated and deleted by its owner', async () => {
    const turn = await ask(asker, 'Blockers?');
    const browser = await signedIn(asker);
    const conversation = `${BASE}/conversations/${turn.conversationId}`;

    const read = await browser.request('GET', conversation);
    const renamed = await send(
      browser,
      'PATCH',
      conversation,
      { title: 'Marble' },
      { 'if-match': '"1"' },
    );
    const stale = await send(browser, 'PATCH', conversation, { title: 'x' }, { 'if-match': '"1"' });
    const rated = await send(browser, 'PUT', `${BASE}/turns/${turn.turnId}/feedback`, {
      verdict: 'wrong',
      reason: 'out_of_date',
    });
    const deleted = await send(browser, 'DELETE', conversation);

    expect(read.json()).toMatchObject({ title: 'Blockers?', turns: [{ turnId: turn.turnId }] });
    expect(renamed.json()).toMatchObject({ title: 'Marble', rowVersion: 2 });
    expect(stale.statusCode).toBe(409);
    expect(rated.statusCode, rated.body).toBe(200);
    expect(deleted.json()).toEqual({ deleted: 1 });
    expect(await count('assistant_turns')).toBe(0);
  });
});
