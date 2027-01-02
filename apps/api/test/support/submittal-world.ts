/**
 * A project with a submittal review chain, seven signed-in people of four companies, the real
 * application and the real planner. For tests of what people are told and what waits for them.
 */
import { randomUUID } from 'node:crypto';
import type { Type } from '@nestjs/common';
import type { SubmittalDetail } from '@pm/contracts';
import { expect } from 'vitest';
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
} from './auth-session-harness.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { makeCopy } from './made-copies.js';
import { switchesWithOff } from './module-switches.js';

export const SECOND_CONTRACTOR = randomUUID();
/** A second consultant office. A test that needs it adds the company, then `join`s. */
export const SUPERVISOR = randomUUID();
/** Two design offices, one for the trade a test names and one for another. */
export const DESIGNER = randomUUID();
export const OTHER_DESIGNER = randomUUID();
export const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer', disciplines: 'all' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller', disciplines: 'all' },
  resident: { org: IDS.consultant, role: 'resident_engineer', disciplines: 'all' },
  mechanical: { org: IDS.consultant, role: 'resident_engineer', disciplines: ['MEP'] },
  // Seated on request with `join`: a project manager could also take the contractor's check.
  manager: { org: IDS.contractor, role: 'project_manager', disciplines: 'all' },
  controller: { org: IDS.consultant, role: 'consultant_document_controller', disciplines: 'all' },
  designManager: {
    org: IDS.consultant,
    role: 'lead_consultant_design_manager',
    disciplines: 'all',
  },
  successor: { org: IDS.consultant, role: 'resident_engineer', disciplines: 'all' },
  rival: { org: SECOND_CONTRACTOR, role: 'contractor_document_controller', disciplines: 'all' },
  // Seated on request with `join`: a second person of that contractor, who checks and closes.
  rivalManager: { org: SECOND_CONTRACTOR, role: 'project_manager', disciplines: 'all' },
  director: { org: IDS.client, role: 'project_director', disciplines: 'all' },
  developer: { org: IDS.client, role: 'developer_representative', disciplines: 'all' },
  supervisor: { org: SUPERVISOR, role: 'resident_engineer', disciplines: 'all' },
  designer: { org: DESIGNER, role: 'resident_engineer', disciplines: 'all' },
  otherDesigner: { org: OTHER_DESIGNER, role: 'resident_engineer', disciplines: 'all' },
  // Seated on request with `join`: the one person here who removes a company, when it hosts.
  lead: { org: IDS.consultant, role: 'lead_consultant_design_manager', disciplines: 'all' },
} as const;
export type Person = keyof typeof PEOPLE;

export const BASE = `/api/v1/projects/${IDS.projectA1}`;
export const COMMENT = 'Add the slip resistance test report and resubmit.';
const FILE_BYTES = 2048;

export let fixture: GrantsFixture;
let app: StartedAuthApp;
export const users = new Map<Person, string>();
export const browsers = new Map<Person, Browser>();
const keys = new InMemoryEventKeys();
const delivered = new Set<string>();

/** The running application, for a test that must reach one of its parts. */
export const application = () => app.app;

export const run = <T extends object>(text: string, values: unknown[] = []) =>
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

export function userOf(name: Person): string {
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

/** Seated by the test that needs them: their roles would change who holds a step elsewhere. */
const JOIN_LATER: ReadonlySet<Person> = new Set([
  'manager',
  'rivalManager',
  'controller',
  'designManager',
  'director',
  'successor',
  'supervisor',
  'designer',
  'otherDesigner',
  'lead',
]);

/** No parameter of its own: it is handed to `beforeAll` as it is. */
export const startWorld = (): Promise<void> => startWorldWith({});

export async function startWorldWith(env: Record<string, string>): Promise<void> {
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
  app = await startAuthApp(env, undefined, fixture.database);
  for (const name of Object.keys(PEOPLE) as Person[]) {
    if (!JOIN_LATER.has(name)) await join(name);
  }
}

export async function join(name: Person): Promise<void> {
  await seat(name);
  const browser = new Browser(app);
  await browser.signIn(name);
  browsers.set(name, browser);
}

/** A fresh sign-in, followed through the fake identity provider as the browser would. */
export async function stepUp(who: Person): Promise<void> {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: who,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

/** The database as the application sees it for one company. */
export const asCompany = <T>(orgId: string, work: (tx: TenantTransaction) => Promise<T>) =>
  fixture.asParty(orgId, work);

export async function stopWorld(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}

export function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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

export async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `${BASE}/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

export async function uploaded(revisionId: string, who: Person = 'engineer'): Promise<string> {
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
      PEOPLE[who].org,
      userOf(who),
      FILE_BYTES,
      // The form a download signs a link for.
      `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  // A submit is refused until the worker has made the copy for review.
  await makeCopy(fixture, {
    attachmentId: id,
    revisionId,
    userId: userOf(who),
    orgId: PEOPLE[who].org,
  });
  return id;
}

/** Runs every event written so far through the planner the worker runs, each once. */
export async function deliver(): Promise<void> {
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

export async function decide(who: Person, id: string, body: object) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  const response = await call(who, 'POST', `${BASE}/workflow/steps/${open.stepId}/decisions`, {
    body,
    version: open.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

export async function sent(): Promise<string> {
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

/** Names the two files a material submittal needs on the draft that is open. */
export async function upload(
  id: string,
  revisionId?: string,
  who: Person = 'engineer',
): Promise<void> {
  const on = revisionId ?? (await read(who, id)).revisionId;
  for (const role of ['datasheet', 'compliance_statement']) {
    const { rowVersion } = await read(who, id);
    const named = await call(
      who,
      'PUT',
      `${BASE}/submittals/${id}/files/${await uploaded(on, who)}`,
      { body: { role }, version: rowVersion },
    );
    expect(named.statusCode, named.body).toBe(200);
  }
}

export async function completeAndSend(
  id: string,
  revisionId: string,
  who: Person = 'engineer',
): Promise<void> {
  await upload(id, revisionId, who);
  const response = await call(who, 'POST', `${BASE}/submittals/${id}/submit`, {
    version: (await read(who, id)).rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

export async function sendNextRevision(id: string, who: Person = 'engineer'): Promise<void> {
  const { rowVersion } = await read(who, id);
  const started = await call(who, 'POST', `${BASE}/submittals/${id}/revisions`, {
    version: rowVersion,
  });
  expect(started.statusCode, started.body).toBe(201);
  await completeAndSend(id, started.json<SubmittalDetail>().revisionId, who);
}

/** A provider of the running application, for a test that has to put its own in place. */
export const provided = <T>(token: Type<T>): T => app.app.get(token);
