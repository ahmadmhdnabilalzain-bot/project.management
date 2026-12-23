/**
 * Who is told about a submittal, with the real application and the real planner: the reviewer when
 * a step waits for them, the submitter when it comes back or passes, and nobody else.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeSubmittals } from '../../src/modules/document-control/submittals/submittal.describe.js';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { notificationConsumers } from '../../src/modules/notification-sources.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { deferredDatabase } from '../../src/platform/database/deferred-database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { makeCopy } from '../support/made-copies.js';
import { switchesWithOff } from '../support/module-switches.js';

const SECOND_CONTRACTOR = randomUUID();
const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer', disciplines: 'all' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller', disciplines: 'all' },
  resident: { org: IDS.consultant, role: 'resident_engineer', disciplines: 'all' },
  mechanical: { org: IDS.consultant, role: 'resident_engineer', disciplines: ['MEP'] },
  // Seated by the last describe alone: a project manager could also take the contractor's check.
  manager: { org: IDS.contractor, role: 'project_manager', disciplines: 'all' },
  rival: { org: SECOND_CONTRACTOR, role: 'contractor_document_controller', disciplines: 'all' },
  developer: { org: IDS.client, role: 'developer_representative', disciplines: 'all' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const COMMENT = 'Add the slip resistance test report and resubmit.';
const FILE_BYTES = 2048;

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();
const keys = new InMemoryEventKeys();
const delivered = new Set<string>();

const run = <T extends object>(text: string, values: unknown[] = []) =>
  fixture.postgres.adminPool.query<T>(text, values);

async function seat(name: Person): Promise<void> {
  const { org, role, disciplines } = PEOPLE[name];
  const [identity, userId, memberId] = [randomUUID(), randomUUID(), randomUUID()];
  users.set(name, userId);
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identity,
    ISSUER,
    name,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, $4)`,
    [userId, IDS.tenantA, identity, name],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identity,
    IDS.tenantA,
  ]);
  await run(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active')`,
    [IDS.tenantA, userId, org],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     select $1, tenant_id, project_id, $2, id from participants
      where project_id = $3 and organisation_id = $4`,
    [memberId, userId, IDS.projectA1, org],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, $4)`,
    [IDS.tenantA, memberId, role, JSON.stringify({ disciplines, locations: 'all' })],
  );
}

function userOf(name: Person): string {
  const id = users.get(name);
  if (id === undefined) throw new Error(`${name} has no user`);
  return id;
}

/** Another contractor with a login on the project and no part in the first one's submittals. */
async function addSecondContractor(): Promise<void> {
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Rival Contracting', '{enabling_contractor}')`,
    [SECOND_CONTRACTOR, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, SECOND_CONTRACTOR],
  );
}

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startGrantsFixture({ poolMax: 6 });
  await addSecondContractor();
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      // The tenant's own chain without a signature: signing has its own story
      // (`signature-decision-session`).
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: randomUUID(),
    }),
  );
  app = await startAuthApp({}, undefined, fixture.database);
  for (const name of Object.keys(PEOPLE) as Person[]) {
    if (name !== 'manager') await join(name);
  }
});

async function join(name: Person): Promise<void> {
  await seat(name);
  const browser = new Browser(app);
  await browser.signIn(name);
  browsers.set(name, browser);
}

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: { body?: object; version?: number } = {},
) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `${BASE}/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

async function uploaded(revisionId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      userOf('engineer'),
      FILE_BYTES,
      `test/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  // A submit is refused until the worker has made the copy for review.
  await makeCopy(fixture, { attachmentId: id, revisionId, userId: userOf('engineer') });
  return id;
}

/** Runs every event written so far through the planner the worker runs, each once. */
async function deliver(): Promise<void> {
  const logger = recordingLogger();
  // The worker binds its pool to the consumers the same way.
  const database = deferredDatabase();
  database.bind(fixture.database);
  const [consumer] = notificationConsumers(logger, switchesWithOff(), database);
  if (consumer === undefined) throw new Error('no planner');
  const { rows } = await run<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
  }>(
    `select id, event_type, aggregate_type, aggregate_id, payload from outbox_event
      where event_type = any($1) order by occurred_at, id`,
    [consumer.subscribes],
  );
  for (const event of rows) {
    if (delivered.has(event.id)) continue;
    delivered.add(event.id);
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
    });
    await runConsumerDelivery(
      {
        database: fixture.database,
        keys: keys.verifyOnly(),
        clock: { now: () => new Date() },
        logger,
      },
      consumer,
      envelope,
    );
  }
}

interface Notice {
  readonly typeKey: string;
  readonly record: { readonly id: string; readonly typeLabel: string; readonly deepLink: string };
  readonly title: string;
}

async function feed(who: Person, submittalId: string) {
  const response = await call(who, 'GET', '/api/v1/me/notifications?limit=50');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: Notice[] }>().data.filter((n) => n.record.id === submittalId);
}

/** Who has a row for this submittal, by type. */
async function told(submittalId: string, typeKey: string): Promise<string[]> {
  const { rows } = await run<{ recipient_user_id: string }>(
    'select recipient_user_id from notification where record_id = $1 and type_key = $2',
    [submittalId, typeKey],
  );
  const names = new Map([...users].map(([name, id]) => [id, name]));
  return rows.map((row) => names.get(row.recipient_user_id) ?? row.recipient_user_id).sort();
}

async function decide(who: Person, id: string, body: object) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  const response = await call(who, 'POST', `${BASE}/workflow/steps/${open.stepId}/decisions`, {
    body,
    version: open.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

async function sent(): Promise<string> {
  const created = await call('engineer', 'POST', `${BASE}/submittals`, {
    body: {
      kind: 'mas',
      titleEn: 'Lobby floor stone',
      disciplineCode: 'ARC',
      specSection: '09 30 00',
      countryOfOrigin: 'AE',
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId } = created.json<SubmittalDetail>();
  await completeAndSend(id, revisionId);
  await deliver();
  return id;
}

async function completeAndSend(id: string, revisionId: string): Promise<void> {
  for (const role of ['datasheet', 'compliance_statement']) {
    const { rowVersion } = await read('engineer', id);
    const named = await call(
      'engineer',
      'PUT',
      `${BASE}/submittals/${id}/files/${await uploaded(revisionId)}`,
      { body: { role }, version: rowVersion },
    );
    expect(named.statusCode, named.body).toBe(200);
  }
  const response = await call('engineer', 'POST', `${BASE}/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

async function sendNextRevision(id: string): Promise<void> {
  const { rowVersion } = await read('engineer', id);
  const started = await call('engineer', 'POST', `${BASE}/submittals/${id}/revisions`, {
    version: rowVersion,
  });
  expect(started.statusCode, started.body).toBe(201);
  await completeAndSend(id, started.json<SubmittalDetail>().revisionId);
}

const OUTSIDERS: readonly Person[] = ['mechanical', 'rival', 'developer'];

async function expectNothingFor(people: readonly Person[], id: string): Promise<void> {
  for (const who of people) expect(await feed(who, id), who).toEqual([]);
}

describe('notifications of a submittal', () => {
  it('tell the reviewer of each step that it waits, and the submitter when it returns', async () => {
    const id = await sent();

    expect(await told(id, 'workflow.step_assigned')).toEqual(['checker']);
    expect(await feed('checker', id)).toMatchObject([
      { typeKey: 'workflow.step_assigned', title: 'A step is waiting for you' },
    ]);

    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    expect(await feed('resident', id)).toMatchObject([{ typeKey: 'workflow.step_assigned' }]);
    await expectNothingFor(OUTSIDERS, id);
    // The answer is not told before the chain has ended.
    expect(await feed('engineer', id)).toEqual([]);

    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();

    expect(await told(id, 'workflow.record_returned')).toEqual(['engineer']);
    const [notice] = await feed('engineer', id);
    expect(notice).toMatchObject({ typeKey: 'workflow.record_returned' });
    expect(JSON.stringify(notice)).not.toContain(COMMENT);
    await expectNothingFor(OUTSIDERS, id);
  });

  it('tell the submitter when the review is complete', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await decide('resident', id, { outcome: 'approved' });
    await deliver();

    expect(await told(id, 'workflow.record_closed')).toEqual(['engineer']);
    expect(await feed('engineer', id)).toMatchObject([{ typeKey: 'workflow.record_closed' }]);
    await expectNothingFor(OUTSIDERS, id);
  });

  it('keep a return by the contractor’s own check inside the contractor', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();

    expect(await told(id, 'workflow.record_returned')).toEqual(['engineer']);
    await expectNothingFor(['resident', ...OUTSIDERS], id);
  });
});

/** The person's trades on the project from now on. */
const moveToDisciplines = (who: Person, disciplines: 'all' | readonly string[]) =>
  run(
    `update project_member_roles r set abac_conditions = $2 from project_members m
      where r.project_member_id = m.id and m.user_id = $1`,
    [users.get(who), JSON.stringify({ disciplines, locations: 'all' })],
  );

describe('what a reader is shown of a submittal', () => {
  it('links to the screen that opens it', async () => {
    const id = await sent();

    expect(await feed('checker', id)).toMatchObject([
      { record: { deepLink: `/projects/${IDS.projectA1}/document-control/submittals/${id}` } },
    ]);
  });

  it('speaks the language the screen asks for, whatever the account is set to', async () => {
    const id = await sent();

    const response = await call('checker', 'GET', '/api/v1/me/notifications?language=ar');

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ data: Notice[] }>().data.find((n) => n.record.id === id)).toMatchObject({
      title: 'خطوة بانتظارك',
      record: { typeLabel: 'تقديم' },
    });
  });

  it('hides a planned notice once the reader’s own role no longer reaches its trade', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();
    expect(await feed('resident', id)).toHaveLength(1);

    await moveToDisciplines('resident', ['MEP']);
    try {
      // Row security still shows the consultant the record, and the row is still there.
      expect(await told(id, 'workflow.step_assigned')).toContain('resident');
      expect(await feed('resident', id)).toEqual([]);
    } finally {
      await moveToDisciplines('resident', 'all');
    }
  });

  it('shows nothing when asked for a company the person does not act for', async () => {
    const id = await sent();
    const describeFor = describeSubmittals(fixture.database, recordingLogger());
    const ask = async (organisationId: string) =>
      (
        await describeFor(
          {
            tenantId: IDS.tenantA,
            userId: users.get('engineer') ?? '',
            organisationId,
            locale: 'en',
          },
          [{ type: 'submittal', id, projectId: IDS.projectA1 }],
        )
      ).get(id);

    expect(await ask(IDS.contractor)).toMatchObject({ typeLabel: 'Submittal' });
    // A notice planned for another company must not be answered with this seat.
    expect(await ask(IDS.consultant)).toBeUndefined();
  });
});

async function withdraw(who: Person, id: string): Promise<void> {
  const { rowVersion } = await read(who, id);
  const response = await call(who, 'POST', `${BASE}/submittals/${id}/withdraw`, {
    version: rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

const WITHDRAWN = 'workflow.record_withdrawn';

describe('a submittal withdrawn during its review', () => {
  beforeAll(() => join('manager'));

  it('is told once to who had the open step, and to nobody else', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    await withdraw('manager', id);
    await deliver();

    expect(await told(id, WITHDRAWN)).toEqual(['resident']);
    const notices = await feed('resident', id);
    expect(notices.filter(({ typeKey }) => typeKey === WITHDRAWN)).toMatchObject([
      { title: 'What was waiting for you has been withdrawn' },
    ]);
  });

  it('is not told when a new revision already waits for them', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await withdraw('manager', id);
    // The planner is late: by then the next revision has reached the reviewer.
    await sendNextRevision(id);
    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    expect(await told(id, WITHDRAWN)).toEqual([]);
  });

  it('says nothing of a withdrawal after the answer, or of a recall', async () => {
    const answered = await sent();
    await decide('checker', answered, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await withdraw('manager', answered);
    const recalled = await sent();
    const { rowVersion } = await read('engineer', recalled);
    const back = await call('engineer', 'POST', `${BASE}/submittals/${recalled}/recall`, {
      version: rowVersion,
    });
    expect(back.statusCode, back.body).toBe(200);
    await deliver();

    expect(await told(answered, WITHDRAWN)).toEqual([]);
    expect(await told(recalled, WITHDRAWN)).toEqual([]);
  });
});
