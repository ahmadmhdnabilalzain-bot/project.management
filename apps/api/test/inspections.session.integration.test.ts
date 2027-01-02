/**
 * Work inspection requests with booking and result (M07-2a, design 04 §3.1), with real sessions:
 * who raises, who books, who records the result, what each company sees, and what the database
 * refuses.
 */
import {
  inspectionChoicesSchema,
  inspectionDetailSchema,
  type InspectionDetail,
  type InspectionList,
  type WidgetData,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const SLOT = { startsAt: '2099-01-05T06:00:00.000Z', endsAt: '2099-01-05T07:00:00.000Z' };
const LATER = { startsAt: '2099-01-06T06:00:00.000Z', endsAt: '2099-01-06T07:00:00.000Z' };

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let engineer: Person;
let inspector: Person;
let developer: Person;
let rival: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** One session a person: signing in again for every call meets the sign-in rate limit. */
const sessions = new Map<string, Promise<Browser>>();

function as(person: Person): Promise<Browser> {
  const known = sessions.get(person.subject);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  const session = browser.signIn(person.subject).then(() => browser);
  sessions.set(person.subject, session);
  return session;
}

async function company(partyType: string, role: string, orgType = partyType): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    orgType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  return person;
}

async function node(table: 'wbs_nodes' | 'location_nodes', type: string, code: string) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, engineer.userId],
  );
  return (rows[0] as { id: string }).id;
}

async function send(
  person: Person,
  method: 'POST' | 'PATCH' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headersOf(version, key), undefined, body);
}

const headersOf = (version: number | undefined, key: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

const read = async (person: Person, id: string): Promise<InspectionDetail> => {
  const response = await (await as(person)).request('GET', `${BASE}/inspection-requests/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return inspectionDetailSchema.strict().parse(response.json());
};

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object = {},
  method: 'POST' | 'PUT' = 'POST',
) =>
  send(
    person,
    method,
    `/inspection-requests/${id}${path}`,
    body,
    (await read(person, id)).rowVersion,
  );

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
}

async function draft(extra: object = {}): Promise<string> {
  const response = await send(engineer, 'POST', '/inspection-requests', {
    disciplineCode: 'CIVIL',
    wbsNodeId: activity,
    locationNodeId: place,
    noItpReason: 'No plan point covers this pour.',
    lang: 'en',
    ...extra,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<InspectionDetail>().id;
}

const answers = (answer: string) => ({
  items: ['approved_drawings', 'approved_materials', 'area_ready'].map((itemKey) => ({
    itemKey,
    answer,
  })),
});

async function scheduled(): Promise<string> {
  const id = await draft();
  await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
  await ok(act(engineer, id, '/submit', SLOT));
  await ok(act(inspector, id, '/slots', { action: 'accept' }));
  return id;
}

async function decide(id: string, outcome: string, comment?: string) {
  const { openStep } = await read(inspector, id);
  if (openStep === null) throw new Error('No open step for the inspector.');
  const browser = await as(inspector);
  return browser.request(
    'POST',
    `${BASE}/workflow/steps/${openStep.stepId}/decisions`,
    headersOf(openStep.rowVersion, randomUUID()),
    undefined,
    { outcome, ...(comment === undefined ? {} : { comment }) },
  );
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  engineer = await company('main_contractor', 'project_manager');
  inspector = await company('lead_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  app = await startAuthApp({}, undefined, database);
  activity = await node('wbs_nodes', 'project', 'P');
  place = await node('location_nodes', 'building', 'B1');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a work inspection, from draft to result', () => {
  it('is drafted, sent with a time, scheduled and approved', async () => {
    const id = await draft({ notes: 'Slab at level two.' });
    const made = await read(engineer, id);
    expect(made).toMatchObject({ status: 'draft', attemptNo: 1, openStep: null });
    expect(made.ref).toContain('WIR');
    expect(made.checklist.map((item) => item.requesterAnswer)).toContain('unanswered');

    // R-7: not sent with a mandatory item unanswered; a price is refused in words.
    await ok(act(engineer, id, '/submit', SLOT), 422);
    await ok(
      act(
        engineer,
        id,
        '/checklist',
        { items: [{ itemKey: 'area_ready', answer: 'na', naReason: 'Costs AED 5.' }] },
        'PUT',
      ),
      422,
    );
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(
      act(engineer, id, '/submit', { startsAt: '2000-01-01T06:00:00.000Z', endsAt: SLOT.endsAt }),
      422,
    );
    await ok(act(engineer, id, '/submit', SLOT));
    expect(await read(engineer, id)).toMatchObject({
      status: 'submitted',
      counterpartOrgId: inspector.organisationId,
      slots: [{ kind: 'requested' }],
      openStep: null,
    });

    // No result before a time is agreed.
    await ok(decide(id, 'approved'), 422);
    // The contractor does not accept its own request.
    await ok(act(engineer, id, '/slots', { action: 'accept' }), 403);
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    expect(await read(engineer, id)).toMatchObject({
      status: 'scheduled',
      scheduledFor: SLOT.startsAt,
    });
    await ok(act(inspector, id, '/slots', { action: 'propose', ...LATER }), 422);

    // The inspector's checklist comes before an approval.
    await ok(decide(id, 'approved'), 422);
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    expect((await read(engineer, id)).checklist[0]?.inspectorAnswer).toBe('unanswered');
    await ok(decide(id, 'approved'));

    const done = await read(engineer, id);
    expect(done).toMatchObject({ status: 'approved', result: 'approved' });
    expect(done.checklist[0]?.inspectorAnswer).toBe('yes');
    await ok(act(engineer, id, '/cancel', { reason: 'Too late.' }), 422);
    await expect(run(`update inspection_attempts set result = 'rejected'`)).rejects.toThrow(
      /cannot change/,
    );
  });

  it('goes to another time and back, then returned and sent again as a new attempt', async () => {
    const id = await draft();
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    await ok(act(inspector, id, '/slots', { action: 'propose', ...LATER }));
    await ok(act(inspector, id, '/slots', { action: 'accept' }), 422);
    await ok(act(engineer, id, '/slots', { action: 'confirm' }));
    expect(await read(engineer, id)).toMatchObject({
      status: 'scheduled',
      scheduledFor: LATER.startsAt,
    });

    await ok(decide(id, 'rejected', 'The cover is short.'));
    expect(await read(engineer, id)).toMatchObject({ status: 'rejected', result: 'rejected' });
    await ok(act(engineer, id, '/attempts'), 200);
    expect(await read(engineer, id)).toMatchObject({
      status: 'draft',
      attemptNo: 2,
      result: null,
      slots: [],
    });
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    await ok(decide(id, 'revise_and_resubmit', 'Drawings missing.'));
    expect(await read(engineer, id)).toMatchObject({ status: 'returned', result: null });
    await ok(act(engineer, id, '/cancel', { reason: 'Not needed now.' }));
    expect((await read(engineer, id)).status).toBe('cancelled');
  });

  it('tells each caller what they may do, and says why a request came back', async () => {
    const choicesOf = async (person: Person) =>
      inspectionChoicesSchema
        .strict()
        .parse((await (await as(person)).request('GET', `${BASE}/inspection-choices`)).json());
    const choices = await choicesOf(engineer);
    expect(choices.canCreate).toBe(true);
    expect(choices.locations.map((one) => one.id)).toContain(place);
    // The project's own root is not a work package.
    expect(choices.workPackages.map((one) => one.id)).not.toContain(activity);
    expect(await choicesOf(inspector)).toEqual({
      canCreate: false,
      disciplines: [],
      anyDiscipline: false,
      locations: [],
      workPackages: [],
    });

    const id = await draft();
    const made = await read(engineer, id);
    expect(made.actions).toEqual(['edit', 'move', 'answer', 'submit', 'cancel']);
    expect(made.location.nameEn).toBe('B1');
    expect(made.ownerName.nameEn).not.toBe('');
    // The client side reads no draft (RULINGS §32).
    const hidden = await (await as(developer)).request('GET', `${BASE}/inspection-requests/${id}`);
    expect(hidden.statusCode).toBe(404);

    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    expect((await read(engineer, id)).actions).toEqual(['cancel']);
    expect((await read(developer, id)).actions).toEqual([]);
    const asked = await read(inspector, id);
    expect(asked.actions).toEqual(['accept', 'propose']);
    expect(asked.counterpartName?.nameEn).not.toBe('');
    await ok(act(inspector, id, '/slots', { action: 'propose', ...LATER }));
    expect((await read(engineer, id)).actions).toEqual(['confirm', 'request', 'cancel']);
    await ok(act(engineer, id, '/slots', { action: 'confirm' }));
    const booked = await read(inspector, id);
    expect(booked.actions).toEqual(['answer', 'draftActions']);
    expect(booked.openStep?.outcomes).toEqual([
      'approved',
      'approved_with_comments',
      'revise_and_resubmit',
      'rejected',
    ]);

    await ok(decide(id, 'revise_and_resubmit', 'Drawings missing.'));
    const back = await read(engineer, id);
    expect(back).toMatchObject({
      result: null,
      decisions: [{ attemptNo: 1, outcome: 'returned', comment: 'Drawings missing.' }],
    });
    expect(back.actions).toEqual(['cancel', 'newAttempt']);
    await ok(act(engineer, id, '/attempts'));
    expect(await read(engineer, id)).toMatchObject({
      attemptNo: 2,
      decisions: [{ attemptNo: 1, outcome: 'returned' }],
    });
  });

  it('offers a limited engineer only their own disciplines, and removes emptied notes', async () => {
    const limited = await company('main_contractor', 'site_engineer');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":["MEP"],"locations":"all"}'
        where project_member_id in (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    const choicesOf = async (person: Person) =>
      inspectionChoicesSchema
        .strict()
        .parse((await (await as(person)).request('GET', `${BASE}/inspection-choices`)).json());
    expect(await choicesOf(limited)).toMatchObject({
      disciplines: ['MEP'],
      anyDiscipline: false,
    });
    // A colleague's limit narrows nobody else: the unlimited engineer may still raise any.
    expect(await choicesOf(engineer)).toMatchObject({
      disciplines: expect.arrayContaining(['MEP']) as string[],
      anyDiscipline: true,
    });
    await draft({ disciplineCode: 'civil' });
    const body = {
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'Duct test.',
      notes: 'Ring first.',
      lang: 'en',
    };
    await ok(
      send(limited, 'POST', '/inspection-requests', { ...body, disciplineCode: 'civil' }),
      403,
    );
    // Their own discipline, however it is typed.
    const made = await send(limited, 'POST', '/inspection-requests', {
      ...body,
      disciplineCode: 'mep',
    });
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json<InspectionDetail>();
    await ok(send(limited, 'PATCH', `/inspection-requests/${id}`, { notes: null }, 1));
    expect((await read(limited, id)).notes).toBeNull();
  });

  it('keeps the actions of an approval with comments open until the inspector accepts them', async () => {
    const id = await scheduled();
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    await ok(decide(id, 'approved_with_comments', 'See the action.'), 422);
    await ok(
      act(
        inspector,
        id,
        '/comment-actions',
        { actions: [{ text: 'Seal the joint.', lang: 'en', dueOn: '2099-02-01' }] },
        'PUT',
      ),
    );
    expect((await read(engineer, id)).commentActions).toEqual([]);
    await ok(decide(id, 'approved_with_comments', 'See the action.'));

    const [action] = (await read(engineer, id)).commentActions;
    expect(action).toMatchObject({ status: 'open', isIssued: true });
    // R-51: the next inspection of this activity and place waits.
    const next = await draft();
    await ok(act(engineer, next, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, next, '/submit', SLOT), 422);

    const path = `/comment-actions/${action?.id ?? ''}`;
    await ok(act(inspector, id, `${path}/accept`), 422);
    await ok(act(engineer, id, `${path}/done`));
    await ok(act(engineer, id, `${path}/accept`), 403);
    await ok(act(inspector, id, `${path}/accept`));
    expect(await read(engineer, id)).toMatchObject({ status: 'approved' });
    await ok(act(engineer, next, '/submit', SLOT));
  });

  it('shows the client the status only, and another company nothing', async () => {
    const id = await scheduled();
    const seen = await read(developer, id);
    expect(seen).toMatchObject({
      status: 'scheduled',
      scheduledFor: SLOT.startsAt,
      isInvolved: false,
      checklist: [],
      slots: [],
      openStep: null,
    });
    const other = await (await as(rival)).request('GET', `${BASE}/inspection-requests/${id}`);
    expect(other.statusCode).toBe(404);
    const listOf = async (person: Person) =>
      (await (await as(person)).request('GET', `${BASE}/inspection-requests?limit=100`))
        .json<{ items: { id: string }[] }>()
        .items.map((item) => item.id);
    expect(await listOf(rival)).toEqual([]);
    expect(await listOf(developer)).toContain(id);
    await ok(
      send(developer, 'PUT', `/inspection-requests/${id}/checklist`, answers('yes'), 1),
      403,
    );
    await ok(send(rival, 'POST', `/inspection-requests/${id}/cancel`, { reason: 'x' }, 1), 404);
    // A person without the seat is out.
    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      developer.userId,
    ]);
    const gone = await (await as(developer)).request('GET', `${BASE}/inspection-requests/${id}`);
    expect([403, 404]).toContain(gone.statusCode);
    await run(`update project_members set deleted_at = null where user_id = $1`, [
      developer.userId,
    ]);
  });

  it('pages the list, replays a key and takes one of two acceptances', async () => {
    const key = randomUUID();
    const body = {
      disciplineCode: 'CIVIL',
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'No plan point.',
      lang: 'en',
    };
    const first = await send(engineer, 'POST', '/inspection-requests', body, undefined, key);
    const again = await send(engineer, 'POST', '/inspection-requests', body, undefined, key);
    expect(again.json<InspectionDetail>().id).toBe(first.json<InspectionDetail>().id);
    const browser = await as(engineer);
    const page = async (cursor?: string) =>
      (
        await browser.request(
          'GET',
          `${BASE}/inspection-requests?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        )
      ).json<{ items: { id: string }[]; nextCursor: string | null }>();
    const one = await page();
    expect(one.items).toHaveLength(2);
    const two = await page(one.nextCursor ?? '');
    expect(two.items.map((item) => item.id)).not.toContain(one.items[1]?.id);

    const id = await draft({ locationNodeId: await node('location_nodes', 'building', 'B2') });
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    const { rowVersion } = await read(inspector, id);
    const both = await Promise.all(
      [1, 2].map(() =>
        send(
          inspector,
          'POST',
          `/inspection-requests/${id}/slots`,
          { action: 'accept' },
          rowVersion,
        ),
      ),
    );
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it('shows no draft and none of the contractor’s words to the client', async () => {
    const statusFor = async (id: string) =>
      (await (await as(developer)).request('GET', `${BASE}/inspection-requests/${id}`)).statusCode;
    const listed = async () =>
      (await (await as(developer)).request('GET', `${BASE}/inspection-requests?limit=100`))
        .json<{ items: { id: string }[] }>()
        .items.map((item) => item.id);

    const id = await draft({ notes: 'Between us.' });
    expect(await statusFor(id)).toBe(404);
    expect(await listed()).not.toContain(id);
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    expect(await read(developer, id)).toMatchObject({
      noItpReason: null,
      notes: null,
      decisions: [],
    });
    await ok(decide(id, 'revise_and_resubmit', 'Drawings missing.'));
    expect((await read(developer, id)).decisions).toEqual([]);
    const returned = await read(developer, id);
    // The next attempt is a draft again: inside the contractor until it is sent. The client
    // goes on reading what was last sent, with no word of the redraft.
    await ok(act(engineer, id, '/attempts'));
    expect(await read(developer, id)).toEqual({ ...returned, rowVersion: 1 });
    expect(await listed()).toContain(id);
    // The consultant who inspected the first attempt wrote none of this one either.
    const seenByInspector = await (
      await as(inspector)
    ).request('GET', `${BASE}/inspection-requests/${id}`);
    expect(seenByInspector.statusCode).toBe(404);
    const toInspector = (
      await (await as(inspector)).request('GET', `${BASE}/inspection-requests?limit=100`)
    ).json<{ items: { id: string }[] }>();
    expect(toInspector.items.map((item) => item.id)).not.toContain(id);
    // Never sent, then cancelled: still never the client's.
    const unsent = await draft();
    await ok(act(engineer, unsent, '/cancel', { reason: 'Raised twice.' }));
    expect(await statusFor(unsent)).toBe(404);
    expect(await listed()).not.toContain(unsent);
  });

  it('hides everything of a redraft, also after it was cancelled unsent', async () => {
    const supervisor = await company('supervision_consultant', 'resident_engineer');
    const id = await scheduled();
    await ok(decide(id, 'rejected', 'The cover is short.'));
    const rejected = await read(developer, id);
    await ok(act(engineer, id, '/attempts'));
    const redraft = await read(engineer, id);
    await ok(
      send(
        engineer,
        'PATCH',
        `/inspection-requests/${id}`,
        { noItpReason: 'Words not sent.', notes: 'Not sent either.', lang: 'ar' },
        redraft.rowVersion,
      ),
    );
    // A different place or activity is a different inspection.
    const elsewhere = await node('location_nodes', 'building', 'B9');
    await ok(
      send(
        engineer,
        'PATCH',
        `/inspection-requests/${id}`,
        { locationNodeId: elsewhere },
        (await read(engineer, id)).rowVersion,
      ),
      422,
    );

    expect(await read(developer, id)).toEqual({ ...rejected, rowVersion: 1 });
    const withStatus = async (status: string) =>
      (
        await (
          await as(developer)
        ).request('GET', `${BASE}/inspection-requests?limit=100&status=${status}`)
      ).json<{ items: { id: string; status: string }[] }>().items;
    expect((await withStatus('rejected')).find((item) => item.id === id)).toMatchObject({
      status: 'rejected',
      attemptNo: 1,
      scheduledFor: SLOT.startsAt,
    });
    expect((await withStatus('draft')).map((item) => item.id)).not.toContain(id);

    await ok(act(engineer, id, '/cancel', { reason: 'Not needed.' }));
    for (const person of [inspector, supervisor]) {
      expect(await read(person, id)).toMatchObject({
        status: 'cancelled',
        noItpReason: 'No plan point covers this pour.',
        notes: null,
        lang: 'en',
        checklist: [],
        slots: [],
      });
    }
    expect((await read(engineer, id)).noItpReason).toBe('Words not sent.');
  });

  it('keeps why each attempt was returned or rejected, for the companies involved', async () => {
    const id = await scheduled();
    await ok(decide(id, 'rejected', 'The cover is short.'));
    const [first] = (await read(engineer, id)).decisions;
    expect(first).toMatchObject({
      attemptNo: 1,
      outcome: 'rejected',
      comment: 'The cover is short.',
      agreedFor: SLOT.startsAt,
    });
    // An inspector may come early: the real time stands beside the agreed one.
    expect(first && first.at < SLOT.startsAt).toBe(true);
    await ok(act(engineer, id, '/attempts'));
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    await ok(decide(id, 'revise_and_resubmit', 'Drawings missing.'));
    for (const person of [engineer, inspector]) {
      expect((await read(person, id)).decisions).toMatchObject([
        { attemptNo: 1, outcome: 'rejected', comment: 'The cover is short.' },
        { attemptNo: 2, outcome: 'returned', comment: 'Drawings missing.', agreedFor: null },
      ]);
    }
    const { rows } = await run(
      `select returned_reason, result, result_comment from inspection_attempts
         where request_id = $1 and attempt_no = 2`,
      [id],
    );
    expect(rows).toEqual([
      { returned_reason: 'Drawings missing.', result: null, result_comment: null },
    ]);
    await expect(
      run(`update inspection_attempts set returned_reason = 'x' where returned_at is not null`),
    ).rejects.toThrow(/cannot change/);
  });

  it('is read by the other main consultants once sent, who decide nothing', async () => {
    const supervisor = await company('supervision_consultant', 'resident_engineer');
    const designer = await company('mep_consultant', 'resident_engineer');
    const statusFor = async (person: Person, id: string) =>
      (await (await as(person)).request('GET', `${BASE}/inspection-requests/${id}`)).statusCode;
    const listOf = async (person: Person) =>
      (await (await as(person)).request('GET', `${BASE}/inspection-requests?limit=100`))
        .json<{ items: { id: string }[] }>()
        .items.map((item) => item.id);

    const id = await draft({ notes: 'Slab at level two.' });
    expect(await statusFor(supervisor, id)).toBe(404);
    expect(await listOf(supervisor)).not.toContain(id);
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    expect(await listOf(supervisor)).toContain(id);
    expect(await read(supervisor, id)).toMatchObject({
      isInvolved: false,
      notes: 'Slab at level two.',
      noItpReason: 'No plan point covers this pour.',
      slots: [{ kind: 'requested' }],
      openStep: null,
    });
    expect((await read(supervisor, id)).checklist).toHaveLength(4);
    expect(await statusFor(designer, id)).toBe(404);
    const version = (await read(supervisor, id)).rowVersion;
    for (const [path, body, method] of [
      ['/slots', { action: 'accept' }, 'POST'],
      ['/checklist', answers('yes'), 'PUT'],
      ['/cancel', { reason: 'x' }, 'POST'],
    ] as const) {
      await ok(send(supervisor, method, `/inspection-requests/${id}${path}`, body, version), 403);
    }
    await ok(decide(id, 'revise_and_resubmit', 'Drawings missing.'));
    expect((await read(supervisor, id)).decisions).toMatchObject([
      { outcome: 'returned', comment: 'Drawings missing.' },
    ]);
  });

  it('lists only the trade and places a person is limited to, in full pages', async () => {
    const tower = await node('location_nodes', 'building', 'B7');
    const inScope = await draft({ locationNodeId: tower, disciplineCode: 'MEP' });
    await draft({ locationNodeId: tower });
    await draft({ disciplineCode: 'MEP' });
    const second = await draft({ locationNodeId: tower, disciplineCode: 'MEP' });
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'site_engineer');
    await run(
      `update project_member_roles
         set abac_conditions = jsonb_build_object('disciplines', array['MEP'],
           'locations', array[$2::text])
         where project_member_id in (select id from project_members where user_id = $1)`,
      [limited.userId, tower],
    );
    const browser = await as(limited);
    const page = async (cursor?: string) =>
      (
        await browser.request(
          'GET',
          `${BASE}/inspection-requests?limit=1${cursor ? `&cursor=${cursor}` : ''}`,
        )
      ).json<{ items: { id: string }[]; nextCursor: string | null }>();
    const one = await page();
    expect(one.items.map((item) => item.id)).toEqual([second]);
    const two = await page(one.nextCursor ?? '');
    expect(two.items.map((item) => item.id)).toEqual([inScope]);
    expect(two.nextCursor).toBeNull();
  });

  it('reads a limit and a request typed in another case as one discipline', async () => {
    const tower = await node('location_nodes', 'building', 'CASE');
    const typed = await draft({ locationNodeId: tower, disciplineCode: 'Mep' });
    await expect(read(engineer, typed)).resolves.toMatchObject({ disciplineCode: 'MEP' });
    // A record from before codes were written in upper case.
    await run(`update inspection_requests set discipline_code = 'Mep' where id = $1`, [typed]);
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'site_engineer');
    await run(
      `update project_member_roles
         set abac_conditions = jsonb_build_object('disciplines', array['mep'],
           'locations', array[$2::text])
         where project_member_id in (select id from project_members where user_id = $1)`,
      [limited.userId, tower],
    );
    const browser = await as(limited);

    const page = (await browser.request('GET', `${BASE}/inspection-requests?limit=10`)).json<{
      items: { id: string }[];
    }>();

    expect(page.items.map((item) => item.id)).toEqual([typed]);
    expect((await browser.request('GET', `${BASE}/inspection-requests/${typed}`)).statusCode).toBe(
      200,
    );
    // Offered as it will be stored, not as the limit was typed.
    expect((await browser.request('GET', `${BASE}/inspection-choices`)).json()).toMatchObject({
      disciplines: ['MEP'],
    });
  });

  it('never lets one person both make and judge, even where the records say they could', async () => {
    const rows = (column: 'created_by' | 'submitted_by', id: string) =>
      column === 'created_by'
        ? run(`update inspection_requests set created_by = $2 where id = $1`, [
            id,
            inspector.userId,
          ])
        : run(`update inspection_attempts set submitted_by = $2 where request_id = $1`, [
            id,
            inspector.userId,
          ]);

    // Nobody else can inspect what the only inspector created: the request is not sent.
    const own = await draft();
    await ok(act(engineer, own, '/checklist', answers('yes'), 'PUT'));
    await rows('created_by', own);
    await ok(act(engineer, own, '/submit', SLOT), 422);

    // The same fault found only at the decision: refused in words.
    const late = await scheduled();
    await ok(act(inspector, late, '/checklist', answers('yes'), 'PUT'));
    const { openStep } = await read(inspector, late);
    await rows('created_by', late);
    const browser = await as(inspector);
    const refused = await browser.request(
      'POST',
      `${BASE}/workflow/steps/${openStep?.stepId ?? ''}/decisions`,
      headersOf(openStep?.rowVersion, randomUUID()),
      undefined,
      { outcome: 'approved' },
    );
    expect(refused.statusCode, refused.body).toBe(403);

    // Whoever sent it does not agree its time.
    const sent = await draft();
    await ok(act(engineer, sent, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, sent, '/submit', SLOT));
    await rows('submitted_by', sent);
    await ok(act(inspector, sent, '/slots', { action: 'accept' }), 403);

    // Whoever reported an action done does not accept it.
    const place2 = await node('location_nodes', 'building', 'B8');
    const id = await draft({ locationNodeId: place2 });
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    await ok(
      act(
        inspector,
        id,
        '/comment-actions',
        { actions: [{ text: 'Seal it.', lang: 'en', dueOn: '2099-02-01' }] },
        'PUT',
      ),
    );
    await ok(decide(id, 'approved_with_comments', 'See the action.'));
    const [action] = (await read(engineer, id)).commentActions;
    const path = `/comment-actions/${action?.id ?? ''}`;
    await ok(act(engineer, id, `${path}/done`));
    await run(`update wir_comment_actions set done_by = $2 where id = $1`, [
      action?.id,
      inspector.userId,
    ]);
    await ok(act(inspector, id, `${path}/accept`), 403);
  });
});

describe('the inspections widget (W07)', () => {
  /** The card's figures as the register's own list gives them to the same person. */
  async function asRegister(person: Person) {
    const browser = await as(person);
    const statuses: string[] = [];
    let cursor = '';
    do {
      const page = await browser.request('GET', `${BASE}/inspection-requests?limit=100${cursor}`);
      expect(page.statusCode, page.body).toBe(200);
      const { items, nextCursor } = page.json<InspectionList>();
      statuses.push(...items.map((one) => one.status));
      cursor = nextCursor === null ? '' : `&cursor=${encodeURIComponent(nextCursor)}`;
    } while (cursor !== '');
    const count = (...wanted: string[]) => statuses.filter((one) => wanted.includes(one)).length;
    return {
      value: count('submitted', 'scheduled'),
      figures: [
        { key: 'toBook', value: count('submitted') },
        { key: 'booked', value: count('scheduled') },
        { key: 'sentBack', value: count('returned') },
        { key: 'approved', value: count('approved', 'approved_with_comments') },
        { key: 'rejected', value: count('rejected') },
      ],
    };
  }

  async function card(person: Person) {
    const answer = await (await as(person)).request('GET', `${BASE}/widgets/W07/data`);
    expect(answer.statusCode, answer.body).toBe(200);
    const data = answer.json<WidgetData>();
    expect(data).toMatchObject({ widgetId: 'W07', widgetVersion: 2, status: 'ready' });
    return data.status === 'ready' ? data.data : undefined;
  }

  // One of each stage the card names, whatever the tests above left behind.
  beforeAll(async () => {
    const waiting = await draft();
    await ok(act(engineer, waiting, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, waiting, '/submit', SLOT));
    await scheduled();
    await ok(decide(await scheduled(), 'rejected', 'The cover is short.'));
    await ok(decide(await scheduled(), 'revise_and_resubmit', 'Drawings missing.'));
    // At another place: its open action would hold back the next request at this one.
    const id = await draft({ locationNodeId: await node('location_nodes', 'building', 'W07') });
    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    const actions = [{ text: 'Seal the joint.', lang: 'en', dueOn: '2099-02-01' }];
    await ok(act(inspector, id, '/comment-actions', { actions }, 'PUT'));
    await ok(decide(id, 'approved_with_comments', 'See the action.'));
  });

  it.each([
    ['the contractor that raises', () => engineer],
    ['the consultant that inspects', () => inspector],
    ['the client', () => developer],
    ['another contractor', () => rival],
  ])('counts for %s what its register lists', async (_label, who) => {
    expect(await card(who())).toEqual(await asRegister(who()));
  });

  it('has something to count, and nothing for another contractor', async () => {
    expect((await asRegister(engineer)).value).toBeGreaterThan(0);
    expect(await card(rival)).toMatchObject({ value: 0 });
    expect(await card(developer)).not.toMatchObject({ value: 0 });
  });

  it('counts for the client a redraft as it was last sent', async () => {
    const id = await scheduled();
    await ok(decide(id, 'rejected', 'The cover is short.'));
    const before = await card(developer);
    await ok(act(engineer, id, '/attempts'), 200);

    expect(await card(developer)).toEqual(before);
    expect(await card(developer)).toEqual(await asRegister(developer));
    expect(await card(engineer)).toEqual(await asRegister(engineer));
  });

  it('counts for a seat limited to a discipline only what that seat lists', async () => {
    await scheduled();
    const whole = await card(inspector);
    const limit = (disciplines: string) =>
      run(
        `update project_member_roles set abac_conditions =
           jsonb_build_object('disciplines', ${disciplines}, 'locations', 'all')
          where project_member_id in (select id from project_members where user_id = $1)`,
        [inspector.userId],
      );
    await limit(`array['MEP']`);
    try {
      expect(await card(inspector)).toEqual(await asRegister(inspector));
      expect(await card(inspector)).not.toEqual(whole);
    } finally {
      await limit(`to_jsonb('all'::text)`);
    }
  });

  it('is not offered to a seat that may view material inspections only', async () => {
    const storekeeper = await company('main_contractor', 'storekeeper');
    const browser = await as(storekeeper);

    expect((await browser.request('GET', `${BASE}/inspection-requests`)).statusCode).toBe(404);
    const board = await browser.request('GET', `${BASE}/dashboards/default`);
    expect(board.statusCode, board.body).toBe(200);
    const offered = board.json<{ widgets: { id: string }[] }>().widgets.map((one) => one.id);
    expect(offered).not.toContain('W07');
    expect((await browser.request('GET', `${BASE}/widgets/W07/data`)).statusCode).toBe(404);
  });

  it('is not there for a company that is not on the project', async () => {
    const elsewhere = randomUUID();
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Other', 'OTH')`, [
      elsewhere,
      TENANT,
    ]);
    const outsider = await seatsOn(run, TENANT).seat(elsewhere);
    const browser = await as(outsider);
    expect((await browser.request('GET', `${BASE}/widgets/W07/data`)).statusCode).toBe(404);
  });
});
