/**
 * Photos of a site blocker (docs/design/offline-drafts.md): a file is as private as its blocker,
 * so the companies that see the blocker are the ones that see and add its files. Real sessions.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const FILES = `/api/v1/projects/${PROJECT}/attachments`;

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
/** The main contractor oversees; the two enabling contractors see their own blockers alone. */
let contractor: Person;
let blocked: Person;
let other: Person;
let blockerId: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function enabler(): Promise<Person> {
  const person = await people.seat(PROJECT);
  await run(`update organisations set party_types = '{enabling_contractor}' where id = $1`, [
    person.organisationId,
  ]);
  await run(`update participants set party_type = 'enabling_contractor' where id = $1`, [
    person.participantId,
  ]);
  return person;
}

const photo = async (person: Person, recordId = blockerId) =>
  (await signedIn(person)).csrfJson('POST', FILES, {
    recordType: 'blocker',
    recordId,
    filename: 'slab.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000,
  });

const list = async (person: Person) =>
  (await signedIn(person)).request('GET', `${FILES}?recordType=blocker&recordId=${blockerId}`);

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
  people = seatsOn(run, TENANT);
  contractor = await people.seat(PROJECT);
  blocked = await enabler();
  other = await enabler();
  app = await startAuthApp({}, undefined, database);
  const root = await run(
    `insert into wbs_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'project', 'P', 'Project', '/P', 0, $3, $3) returning id`,
    [TENANT, PROJECT, contractor.userId],
  );
  const activity = await run(
    `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path,
       depth, created_by, updated_by)
     values ($1, $2, $3, 'activity', 'A1', 'Slab', '/P/A1', 1, $4, $4) returning id`,
    [TENANT, PROJECT, (root.rows[0] as { id: string }).id, contractor.userId],
  );
  const raised = await (
    await signedIn(contractor)
  ).csrfJson('POST', `/api/v1/projects/${PROJECT}/blockers`, {
    clientId: randomUUID(),
    blockedOrgId: blocked.organisationId,
    blockingOrgId: contractor.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Slab not cast',
    wbsNodeId: (activity.rows[0] as { id: string }).id,
    neededBy: '2026-12-30',
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(raised.statusCode, raised.body).toBe(201);
  blockerId = raised.json<{ blockerId: string }>().blockerId;
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the photos of a blocker', () => {
  it('are added by the companies the blocker is between, and read by them', async () => {
    for (const person of [contractor, blocked]) {
      const added = await photo(person);
      expect(added.statusCode, added.body).toBe(201);
      expect((await list(person)).statusCode).toBe(200);
    }
  });

  it('are neither added nor read by a company that does not see the blocker', async () => {
    expect((await photo(other)).statusCode).toBe(422);
    expect((await list(other)).statusCode).toBe(404);
  });

  it('cannot be hung on a blocker that does not exist', async () => {
    expect((await photo(contractor, randomUUID())).statusCode).toBe(422);
  });

  it('are closed to a person who lost the seat', async () => {
    const person = await people.seat(PROJECT);
    await run(`update project_members set deleted_at = now() where user_id = $1`, [person.userId]);

    expect([403, 404]).toContain((await photo(person)).statusCode);
    expect([403, 404]).toContain((await list(person)).statusCode);
  });

  it('are not added by a suspended company, which still reads them', async () => {
    const person = await enabler();
    await run(`update blockers set blocked_org_id = $1 where id = $2`, [
      person.organisationId,
      blockerId,
    ]);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);

    expect((await photo(person)).statusCode).toBe(403);
    expect((await list(person)).statusCode).toBe(200);
  });
});
