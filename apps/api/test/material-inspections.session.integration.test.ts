/**
 * Material inspection requests (M07-3a, design 04 §3.2), with real sessions: the storekeeper raises,
 * the consultant inspects, what does not match the approval is not approved, and the other kind of
 * inspection is not reachable through these routes.
 */
import {
  INSPECTION_LIMITS,
  inspectionChoicesSchema,
  inspectionDetailSchema,
  inspectionListSchema,
  searchResponseSchema,
  type InspectionDetail,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationSources } from '../src/modules/notification-sources.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { switchesWithOff } from './support/module-switches.js';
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
const ITEMS = ['brand_matches', 'model_matches', 'batch_matches', 'no_damage', 'papers'];

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let engineer: Person;
let storekeeper: Person;
let inspector: Person;
let developer: Person;
let rival: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** One sign-in per person: signing in is rate limited. */
const sessions = new Map<string, Promise<Browser>>();
function as(person: Person): Promise<Browser> {
  let session = sessions.get(person.userId);
  if (session === undefined) {
    const browser = new Browser(app);
    session = browser.signIn(person.subject).then(() => browser);
    sessions.set(person.userId, session);
  }
  return session;
}

const unlimited = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await unlimited(person, role);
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

/** A material submittal of the contractor, in the given state and held by it. */
async function submittal(
  state: string,
  holder: Person = engineer,
  discipline: string | null = null,
): Promise<string> {
  const id = randomUUID();
  const revision = randomUUID();
  const by = [TENANT, PROJECT, holder.organisationId, holder.userId];
  // One transaction: the database asks at its end that a record has its originator grant.
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into submittals (tenant_id, project_id, owner_org_id, created_by, updated_by, id, kind,
         handler_user_id) values ($1, $2, $3, $4, $4, $5, 'mas', $4)`,
      [...by, id],
    );
    await client.query(
      `insert into submittal_revisions (tenant_id, project_id, owner_org_id, created_by, updated_by,
         id, submittal_id, revision_no, state, title_en, discipline_code)
       values ($1, $2, $3, $4, $4, $5, $6, 1, $7, 'Stone', $8)`,
      [...by, revision, id, state, discipline],
    );
    for (const [type, record] of [
      ['submittal', id],
      ['submittal_revision', revision],
    ]) {
      await client.query(
        `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
           grant_role, granted_by_org_id) values ($1, $2, $3, $4, $5, 'originator', $5)`,
        [TENANT, PROJECT, type, record, holder.organisationId],
      );
    }
    await client.query('commit');
  } finally {
    // Destroyed, so a transaction that failed half-way does not go back to the pool.
    client.release(true);
  }
  return id;
}

/** Delivers the inspection and approval events of the outbox, as the relay and worker would. */
async function deliverNotices(): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), database, logger),
    logger,
  });
  const { rows } = await fixture.adminPool.query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor_type: 'user';
    actor_id: string;
  }>(`select * from outbox_event order by seq`);
  for (const event of rows) {
    if (!consumer.subscribes.includes(event.event_type)) continue;
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: event.actor_type, id: event.actor_id },
    });
    await runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
      consumer,
      envelope,
    );
  }
}

/** A later revision of a submittal, in the given state, granted as the first one is. */
async function revise(id: string, revisionNo: number, state: string): Promise<void> {
  await run(
    `with made as (
       insert into submittal_revisions (tenant_id, project_id, owner_org_id, created_by,
         updated_by, submittal_id, revision_no, state, title_en)
       select tenant_id, project_id, owner_org_id, created_by, updated_by, id, $2, $3, 'Stone'
         from submittals where id = $1
       returning tenant_id, project_id, id, owner_org_id)
     insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
       grant_role, granted_by_org_id)
     select tenant_id, project_id, 'submittal_revision', id, owner_org_id, 'originator',
       owner_org_id from made`,
    [id, revisionNo, state],
  );
}

/** Lets a company read a submittal and every revision it has so far. */
async function shareWith(reader: Person, submittalId: string): Promise<void> {
  await run(
    `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
       grant_role, granted_by_org_id)
     select tenant_id, project_id, record_type, record_id, $2, 'reviewer', org_id
       from record_party_grant
      where grant_role = 'originator' and (record_id = $1 or record_id in
        (select id from submittal_revisions where submittal_id = $1))
     on conflict do nothing`,
    [submittalId, reader.organisationId],
  );
}

const delivery = (extra: object = {}) => ({
  noMasReason: 'Sand needs no material submittal.',
  brand: 'Al Noor',
  quantity: 12.5,
  uom: 'm3',
  damageFound: false,
  ...extra,
});

const request = (material: object = delivery()) => ({
  disciplineCode: 'civil',
  wbsNodeId: activity,
  locationNodeId: place,
  noItpReason: 'No plan point covers this delivery.',
  lang: 'en',
  material,
});

async function send(
  person: Person,
  method: 'POST' | 'PATCH' | 'PUT',
  url: string,
  body: object,
  version?: number,
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${randomUUID()}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);

const read = async (person: Person, id: string): Promise<InspectionDetail> => {
  const response = await get(person, `/material-inspections/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return inspectionDetailSchema.strict().parse(response.json());
};

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object,
  method: 'POST' | 'PUT' | 'PATCH' = 'POST',
) => {
  const { rowVersion } = await read(person, id);
  return send(person, method, `/material-inspections/${id}${path}`, body, rowVersion);
};

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
}

async function draft(material?: object, who: Person = storekeeper): Promise<string> {
  const response = await send(who, 'POST', '/material-inspections', request(material));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<InspectionDetail>().id;
}

const answers = (answer: string, changed: Record<string, string> = {}) => ({
  items: ITEMS.map((itemKey) => ({ itemKey, answer: changed[itemKey] ?? answer })),
});

async function scheduled(material?: object): Promise<string> {
  const id = await draft(material);
  await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
  await ok(act(storekeeper, id, '/submit', SLOT));
  await ok(act(inspector, id, '/slots', { action: 'accept' }));
  return id;
}

async function decide(id: string, outcome: string, comment?: string) {
  const { openStep } = await read(inspector, id);
  if (openStep === null) throw new Error('No open step for the inspector.');
  const url = `/workflow/steps/${openStep.stepId}/decisions`;
  const body = { outcome, ...(comment === undefined ? {} : { comment }) };
  return send(inspector, 'POST', url, body, openStep.rowVersion);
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
  storekeeper = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'storekeeper');
  await unlimited(storekeeper, 'storekeeper');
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

describe('a material inspection', () => {
  it('is raised by the storekeeper, numbered apart and approved with its delivery', async () => {
    const id = await draft(delivery({ poRef: 'PO-7', model: 'Washed' }));
    const made = await read(storekeeper, id);
    expect(made.ref).toContain('MIR');
    expect(made.disciplineCode).toBe('CIVIL');
    expect(made.material).toMatchObject({ brand: 'Al Noor', quantity: 12.5, poRef: 'PO-7' });
    expect(made.checklist.map((one) => one.itemKey)).toEqual(ITEMS);

    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    await ok(decide(id, 'approved'));
    expect(await read(storekeeper, id)).toMatchObject({ status: 'approved', result: 'approved' });

    const { rows } = await run(
      `select distinct record_type, split_part(action, '.', 1) as verb from audit_event
        where record_id = $1`,
      [id],
    );
    expect(rows).toEqual([{ record_type: 'mir', verb: 'mir' }]);
  });

  it('is not approved when the delivery is not the approved material, only sent back', async () => {
    const id = await scheduled();
    const differs = answers('yes', { brand_matches: 'no' });
    await ok(act(inspector, id, '/checklist', differs, 'PUT'));
    for (const outcome of ['approved', 'approved_with_comments']) {
      const refused = await decide(id, outcome, 'Another brand.');
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json<{ code: string }>().code).toBe('MIR_MAS_MISMATCH');
    }
    await ok(decide(id, 'rejected', 'Another brand.'));
    expect(await read(engineer, id)).toMatchObject({ status: 'rejected' });
  });

  it('is not approved once the approval it names has ended, only sent back', async () => {
    const named = await submittal('approved');
    await shareWith(inspector, named);
    const id = await scheduled(delivery({ noMasReason: undefined, materialSubmittalId: named }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));
    // The newest decision counts: a later rejection ends the approval named at the raising.
    await revise(named, 2, 'rejected');
    await shareWith(inspector, named);

    for (const outcome of ['approved', 'approved_with_comments']) {
      const refused = await decide(id, outcome, 'Approved at the raising.');
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json<{ code: string }>().code).toBe('MIR_MAS_NOT_APPROVED');
    }
    await ok(decide(id, 'rejected', 'The approval has ended.'));
    expect(await read(engineer, id)).toMatchObject({ status: 'rejected' });
  });

  it('is approved while the named approval stands, whatever else is still in review', async () => {
    const named = await submittal('approved');
    await revise(named, 2, 'in_review');
    await shareWith(inspector, named);
    const id = await scheduled(delivery({ noMasReason: undefined, materialSubmittalId: named }));
    await ok(act(inspector, id, '/checklist', answers('yes'), 'PUT'));

    await ok(decide(id, 'approved'));
    expect(await read(engineer, id)).toMatchObject({ status: 'approved' });
  });

  it('names an approved submittal the raiser reads, or says why there is none', async () => {
    const approved = await submittal('approved');
    const named = { noMasReason: undefined, materialSubmittalId: approved };
    const id = await draft(delivery(named));
    expect((await read(storekeeper, id)).material).toMatchObject({
      materialSubmittalId: approved,
      noMasReason: null,
    });

    const waiting = await submittal('in_review');
    const others = await submittal('approved', rival);
    const offered = async (who: Person) =>
      inspectionChoicesSchema
        .strict()
        .parse((await get(who, '/material-inspection-choices')).json()).materialSubmittals;
    const idsFor = async (who: Person) => (await offered(who))?.map((one) => one.id);
    // The form offers only what the caller may view: approved, and of its own company.
    const names = await idsFor(engineer);
    expect(names).toContain(approved);
    expect(names).not.toContain(waiting);
    expect(names).not.toContain(others);
    // A storekeeper holds the narrow right to pick one: their company's, and no more of it.
    const [picked] = ((await offered(storekeeper)) ?? []).filter((one) => one.id === approved);
    expect(picked).toEqual({
      id: approved,
      ref: null,
      titleEn: 'Stone',
      titleAr: null,
      revisionNo: 1,
    });
    expect(await idsFor(storekeeper)).not.toContain(others);
    // Another company's submittal the contractor is let read: viewed by the view right only.
    const shared = await submittal('approved', rival);
    await run(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $2, 'reviewer', org_id
         from record_party_grant
        where record_id = $1 or record_id in
          (select id from submittal_revisions where submittal_id = $1)`,
      [shared, engineer.organisationId],
    );
    expect(await idsFor(engineer)).toContain(shared);
    expect(await idsFor(storekeeper)).not.toContain(shared);
    // Whoever may raise a material request has the list.
    const manager = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'qa_qc_manager');
    await unlimited(manager, 'qa_qc_manager');
    expect(await idsFor(manager)).toContain(approved);
    // Naming by id is held to the same rule as the list.
    const byId = await send(
      storekeeper,
      'POST',
      '/material-inspections',
      request(delivery({ noMasReason: undefined, materialSubmittalId: shared })),
    );
    expect(byId.statusCode, byId.body).toBe(422);
    // A discipline limit narrows the list as it narrows the submittals.
    const civil = await submittal('approved', engineer, 'CIVIL');
    const electrical = await submittal('approved', engineer, 'ELEC');
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'site_engineer');
    await run(
      `update project_member_roles set role_key = 'site_engineer',
         abac_conditions = '{"disciplines":["CIVIL"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    expect(await idsFor(limited)).toContain(civil);
    expect(await idsFor(limited)).not.toContain(electrical);
    // A company that raises nothing is told of none.
    expect(await offered(inspector)).toBeUndefined();
    expect(await offered(developer)).toBeUndefined();
    const work = await get(engineer, '/inspection-choices');
    expect(inspectionChoicesSchema.parse(work.json()).materialSubmittals).toBeUndefined();

    const refused = [
      delivery({ noMasReason: undefined }),
      delivery({ materialSubmittalId: approved }),
      delivery({ damageFound: true }),
      delivery({ quantity: 0 }),
      delivery({ noMasReason: 'Costs AED 5.' }),
      delivery({ noMasReason: undefined, materialSubmittalId: waiting }),
      delivery({ noMasReason: undefined, materialSubmittalId: others }),
    ];
    for (const material of refused) {
      const response = await send(storekeeper, 'POST', '/material-inspections', request(material));
      expect([400, 422], `${JSON.stringify(material)}: ${response.body}`).toContain(
        response.statusCode,
      );
    }
  });

  it('says the reference of the named submittal, and who may open it', async () => {
    const approved = await submittal('approved');
    await run(`update submittals set ref = 'TWR-MAS-9' where id = $1`, [approved]);
    const named = { noMasReason: undefined, materialSubmittalId: approved };
    const id = await draft(delivery(named));
    const seen = async (who: Person) => (await read(who, id)).material?.submittal;

    expect(await seen(storekeeper)).toEqual({ ref: 'TWR-MAS-9', mayOpen: false });
    expect(await seen(engineer)).toEqual({ ref: 'TWR-MAS-9', mayOpen: true });
    // A later rejection ends the approval, not the reference of what was named.
    await revise(approved, 2, 'rejected');
    expect(await seen(engineer)).toEqual({ ref: 'TWR-MAS-9', mayOpen: true });
  });

  it('counts a submittal only while its newest decided revision is approved', async () => {
    const id = await submittal('approved');
    const offered = async () =>
      inspectionChoicesSchema
        .parse((await get(storekeeper, '/material-inspection-choices')).json())
        .materialSubmittals?.find((one) => one.id === id);
    // A revision still under review decides nothing.
    await revise(id, 2, 'in_review');
    expect(await offered()).toMatchObject({ revisionNo: 1 });

    await revise(id, 3, 'rejected');

    expect(await offered()).toBeUndefined();
    const named = delivery({ noMasReason: undefined, materialSubmittalId: id });
    const response = await send(storekeeper, 'POST', '/material-inspections', request(named));
    expect(response.statusCode, response.body).toBe(422);
  });

  it('is linked in a notice to a page the app has', async () => {
    await scheduled();
    await deliverNotices();
    const feed = await (await as(inspector)).request('GET', '/api/v1/me/notifications');
    expect(feed.body).toContain(`/projects/${PROJECT}/quality/materials/`);
    expect(feed.body).not.toContain('/quality/material-inspections/');
  });

  it('keeps its delivery as sent', async () => {
    const id = await draft();
    const changed = delivery({ quantity: 10, damageFound: true, damageNotes: 'Two bags torn.' });
    await ok(act(storekeeper, id, '', { material: changed }, 'PATCH'));
    expect((await read(storekeeper, id)).material).toMatchObject({ quantity: 10 });
    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    await ok(act(storekeeper, id, '', { material: delivery() }, 'PATCH'), 422);
    await expect(
      run(`update inspection_materials set quantity = 99 where request_id = $1`, [id]),
    ).rejects.toThrow(/before it is sent/);

    // Nor on the next attempt: another delivery is another request.
    await ok(act(inspector, id, '/slots', { action: 'accept' }));
    await ok(decide(id, 'revise_and_resubmit', 'Papers missing.'));
    await ok(act(storekeeper, id, '/attempts', {}));
    const late = await act(storekeeper, id, '', { material: delivery() }, 'PATCH');
    expect(late.statusCode, late.body).toBe(422);
    expect(late.json<{ code: string }>().code).toBe('INSPECTION_NOT_EDITABLE');
  });

  it('is shown to each company as far as it may be, and only through its own routes', async () => {
    const id = await draft();
    const one = `/material-inspections/${id}`;
    await ok(get(rival, one), 404);
    await ok(get(inspector, one), 404);
    await ok(act(storekeeper, id, '/checklist', answers('yes'), 'PUT'));
    await ok(act(storekeeper, id, '/submit', SLOT));
    const seen = await read(developer, id);
    expect(seen).toMatchObject({ isStatusOnly: true, checklist: [] });
    expect(seen.material).toBeUndefined();

    // A storekeeper holds no right on work inspections, and neither kind opens as the other.
    await ok(get(storekeeper, '/inspection-requests'), 404);
    await ok(get(engineer, `/inspection-requests/${id}`), 404);
    const work = await send(engineer, 'POST', '/inspection-requests', {
      ...request(),
      material: undefined,
    });
    expect(work.statusCode, work.body).toBe(201);
    const workId = work.json<InspectionDetail>().id;
    await ok(get(engineer, `/material-inspections/${workId}`), 404);

    const listed = async (url: string) =>
      inspectionListSchema.parse((await get(engineer, url)).json()).items.map((item) => item.id);
    expect(await listed('/material-inspections')).toContain(id);
    expect(await listed('/material-inspections')).not.toContain(workId);

    // Search reads under `wir:view`, so it finds the work request and never the material one.
    const found = async (q: string) => {
      const response = await get(engineer, `/search?q=${q}`);
      expect(response.statusCode, response.body).toBe(200);
      return searchResponseSchema
        .parse(response.json())
        .groups.flatMap((group) => group.items.map((item) => item.id));
    };
    expect(await found('WIR')).toContain(workId);
    expect(await found('MIR')).toEqual([]);
    expect(await listed('/inspection-requests')).toContain(workId);
    expect(await listed('/inspection-requests')).not.toContain(id);

    const choices = await get(storekeeper, '/material-inspection-choices');
    expect(choices.json<{ canCreate: boolean }>().canCreate).toBe(true);
  });

  // Last: it fills the project with a thousand approvals.
  it('narrows the approved materials to the caller before it cuts the list', async () => {
    // As many electrical approvals as the list holds, each ahead of the civil one by reference.
    const civil = await submittal('approved', engineer, 'CIVIL');
    await run(`update submittals set ref = 'AAA-1' where id = $1`, [civil]);
    await run(
      `with made as (
         insert into submittals (tenant_id, project_id, owner_org_id, created_by, updated_by, kind,
           handler_user_id, ref)
         select $1, $2, $3, $4, $4, 'mas', $4, 'ZZZ-' || n from generate_series(1, $5::int) as n
         returning id, tenant_id, project_id, owner_org_id, created_by),
       revised as (
         insert into submittal_revisions (tenant_id, project_id, owner_org_id, created_by,
           updated_by, submittal_id, revision_no, state, title_en, discipline_code)
         select tenant_id, project_id, owner_org_id, created_by, created_by, id, 1, 'approved',
           'Cable', 'ELEC' from made
         returning tenant_id, project_id, id, owner_org_id)
       insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       select tenant_id, project_id, 'submittal', id, owner_org_id, 'originator', owner_org_id
         from made
       union all
       select tenant_id, project_id, 'submittal_revision', id, owner_org_id, 'originator',
         owner_org_id from revised`,
      [TENANT, PROJECT, engineer.organisationId, engineer.userId, INSPECTION_LIMITS.choices],
    );
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, engineer, 'site_engineer');
    await run(
      `update project_member_roles set role_key = 'site_engineer',
         abac_conditions = '{"disciplines":["CIVIL"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId],
    );

    const choices = inspectionChoicesSchema.parse(
      (await get(limited, '/material-inspection-choices')).json(),
    );

    expect(choices.materialSubmittals?.map((one) => one.id)).toContain(civil);
    const all = inspectionChoicesSchema.parse(
      (await get(engineer, '/material-inspection-choices')).json(),
    );
    expect(all.materialSubmittals).toHaveLength(INSPECTION_LIMITS.choices);
  });
});
