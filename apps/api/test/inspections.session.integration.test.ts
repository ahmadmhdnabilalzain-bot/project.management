/**
 * Work inspection requests with booking and result (M07-2a, design 04 §3.1), with real sessions:
 * who raises, who books, who records the result, what each company sees, and what the database
 * refuses.
 */
import {
  inspectionChoicesSchema,
  inspectionDetailSchema,
  type InspectionDetail,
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

async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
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

  it('tells each caller what they may do, and keeps why a request came back', async () => {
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
      locations: [],
      workPackages: [],
    });

    const id = await draft();
    const made = await read(engineer, id);
    expect(made.actions).toEqual(['edit', 'answer', 'submit', 'cancel']);
    expect(made.location.nameEn).toBe('B1');
    expect(made.ownerName.nameEn).not.toBe('');
    expect((await read(developer, id)).actions).toEqual([]);

    await ok(act(engineer, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(engineer, id, '/submit', SLOT));
    expect((await read(engineer, id)).actions).toEqual(['cancel']);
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
    expect(back).toMatchObject({ result: null, resultComment: 'Drawings missing.' });
    expect(back.actions).toEqual(['cancel', 'newAttempt']);
    await ok(act(engineer, id, '/attempts'));
    expect(await read(engineer, id)).toMatchObject({
      resultComment: null,
      earlierAttempts: [{ attemptNo: 1, result: null, comment: 'Drawings missing.' }],
    });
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
});
