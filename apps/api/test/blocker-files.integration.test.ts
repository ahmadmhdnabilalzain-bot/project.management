/**
 * Photos of a site blocker (docs/design/offline-drafts.md): a file is as private as its blocker,
 * so the companies that see the blocker are the ones that see and add its files. Real sessions.
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type MinioFixture, startMinio } from './support/minio.js';
import { type Person, seatsOn } from './support/seats.js';

/** A day ahead of today in the UAE: a date written down here would one day be past. */
const NEEDED_BY = dubaiDateOf(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));

const TENANT = randomUUID();
const PROJECT = randomUUID();
const FILES = `/api/v1/projects/${PROJECT}/attachments`;

let fixture: MigratedPostgres;
let database: Database;
let minio: MinioFixture;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
/** The main contractor oversees; the two enabling contractors see their own blockers alone. */
let contractor: Person;
let blocked: Person;
let other: Person;
let blockerId: string;
let activityId: string;
let placeId: string;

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

const PHOTO = { filename: 'slab.jpg', contentType: 'image/jpeg', sizeBytes: 1000 };

const photo = async (person: Person, recordId = blockerId) =>
  (await signedIn(person)).csrfJson('POST', FILES, { recordType: 'blocker', recordId, ...PHOTO });

const list = async (person: Person, recordId = blockerId) =>
  (await signedIn(person)).request('GET', `${FILES}?recordType=blocker&recordId=${recordId}`);

const raise = async (person: Person, headers: Record<string, string> = {}) =>
  (await signedIn(person)).request(
    'POST',
    `/api/v1/projects/${PROJECT}/blockers`,
    { 'x-pm-csrf': '1', origin: ORIGIN, ...headers },
    undefined,
    {
      clientId: randomUUID(),
      blockedOrgId: person.organisationId,
      blockingOrgId: (person.organisationId === contractor.organisationId ? other : contractor)
        .organisationId,
      reasonCategory: 'preceding_work',
      titleEn: 'No access',
      wbsNodeId: activityId,
      locationId: placeId,
      neededBy: NEEDED_BY,
      impactLevel: 'high',
      source: { kind: 'manual' },
    },
  );

/** A foreman of that company, who answers for the one building. */
async function foremanOf(manager: Person): Promise<Person> {
  const person = await people.colleague(PROJECT, manager, 'foreman');
  await run(
    `update project_member_roles set abac_conditions = $1
     where project_member_id in (select id from project_members where user_id = $2)`,
    [JSON.stringify({ locations: [placeId] }), person.userId],
  );
  return person;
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
  people = seatsOn(run, TENANT);
  contractor = await people.seat(PROJECT);
  blocked = await enabler();
  other = await enabler();
  minio = await startMinio('pm-blocker-files');
  app = await startAuthApp(
    {
      S3_ENDPOINT: minio.config.endpoint ?? '',
      S3_REGION: minio.config.region,
      S3_BUCKET: minio.config.bucket,
      S3_ACCESS_KEY_ID: minio.config.accessKeyId,
      S3_SECRET_ACCESS_KEY: minio.config.secretAccessKey,
      S3_UPLOAD_ACCESS_KEY_ID: minio.config.upload.accessKeyId,
      S3_UPLOAD_SECRET_ACCESS_KEY: minio.config.upload.secretAccessKey,
      S3_FORCE_PATH_STYLE: 'true',
    },
    undefined,
    database,
  );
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
  activityId = (activity.rows[0] as { id: string }).id;
  const place = await run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'T1', 'Tower one', '/T1', 0, $3, $3) returning id`,
    [TENANT, PROJECT, contractor.userId],
  );
  placeId = (place.rows[0] as { id: string }).id;
  const raised = await (
    await signedIn(contractor)
  ).csrfJson('POST', `/api/v1/projects/${PROJECT}/blockers`, {
    clientId: randomUUID(),
    blockedOrgId: blocked.organisationId,
    blockingOrgId: contractor.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Slab not cast',
    wbsNodeId: activityId,
    neededBy: NEEDED_BY,
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(raised.statusCode, raised.body).toBe(201);
  blockerId = raised.json<{ blockerId: string }>().blockerId;
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
  await minio.stop();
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

describe('the photos of a person who may raise but not read the register', () => {
  it.each(['main contractor', 'enabling contractor'])(
    'are added and listed by the foreman who raised the blocker (%s)',
    async (company) => {
      const manager = company === 'main contractor' ? contractor : blocked;
      const foreman = await foremanOf(manager);
      const colleague = await foremanOf(manager);
      const raised = await raise(foreman);
      expect(raised.statusCode, raised.body).toBe(201);
      const own = raised.json<{ blockerId: string }>().blockerId;

      const added = await photo(foreman, own);
      expect(added.statusCode, added.body).toBe(201);
      expect((await list(foreman, own)).statusCode).toBe(200);
      // Another foreman of the company did not raise it.
      expect((await photo(colleague, own)).statusCode).toBe(422);
      expect((await list(colleague, own)).statusCode).toBe(404);
      // Nor does raising one open the others at the same place.
      const managers = (await raise(manager)).json<{ blockerId: string }>().blockerId;
      expect((await photo(foreman, managers)).statusCode).toBe(422);
      expect((await list(foreman, managers)).statusCode).toBe(404);

      await run(`update project_members set deleted_at = now() where user_id = $1`, [
        foreman.userId,
      ]);
      expect([403, 404]).toContain((await photo(foreman, own)).statusCode);
      expect([403, 404]).toContain((await list(foreman, own)).statusCode);
    },
  );
});

/** A slot, the bytes into storage, and the confirmation: what the web app does with a photo. */
async function send(person: Person, recordId: string, bytes: Uint8Array) {
  const browser = await signedIn(person);
  const slot = await browser.csrfJson('POST', FILES, {
    recordType: 'blocker',
    recordId,
    ...PHOTO,
    sizeBytes: bytes.length,
  });
  expect(slot.statusCode, slot.body).toBe(201);
  const { attachment, upload } = slot.json<{
    attachment: { id: string };
    upload: { url: string };
  }>();
  const put = await fetch(upload.url, {
    method: 'PUT',
    headers: { 'content-type': PHOTO.contentType },
    body: bytes,
  });
  expect(put.status).toBe(200);
  const done = await browser.csrfJson('POST', `${FILES}/${attachment.id}/complete`, {
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  expect(done.statusCode, done.body).toBe(200);
  return attachment.id;
}

const open = async (person: Person, attachmentId: string) =>
  (await signedIn(person)).request('GET', `${FILES}/${attachmentId}/download`);

/** The company that holds the blocker says it has seen it. */
const acknowledge = async (holder: Person, id: string) =>
  (await signedIn(holder)).request(
    'POST',
    `/api/v1/projects/${PROJECT}/blockers/${id}/acknowledge`,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'if-match': '"1"',
      'idempotency-key': `"${randomUUID()}"`,
    },
    undefined,
    {},
  );

async function ownBlocker(person: Person): Promise<string> {
  const raised = await raise(person);
  expect(raised.statusCode, raised.body).toBe(201);
  return raised.json<{ blockerId: string }>().blockerId;
}

describe('the photo of a foreman who raised the blocker', () => {
  it.each(['main contractor', 'enabling contractor'])(
    'goes from the slot to a file that opens (%s)',
    async (company) => {
      const foreman = await foremanOf(company === 'main contractor' ? contractor : blocked);
      const own = await ownBlocker(foreman);
      const bytes = new TextEncoder().encode(`photo of ${company}`);

      const link = await open(foreman, await send(foreman, own, bytes));

      expect(link.statusCode, link.body).toBe(200);
      const file = await fetch(link.json<{ download: { url: string } }>().download.url);
      expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...bytes]);
    },
  );

  it('is closed to them once the company that holds the blocker has acted on it', async () => {
    const foreman = await foremanOf(blocked);
    const own = await ownBlocker(foreman);
    const file = await send(foreman, own, new TextEncoder().encode('before'));

    const seen = await acknowledge(contractor, own);
    expect(seen.statusCode, seen.body).toBe(200);

    expect((await photo(foreman, own)).statusCode).toBe(422);
    expect((await list(foreman, own)).statusCode).toBe(404);
    expect((await open(foreman, file)).statusCode).toBe(404);
    // Who reads the register reads it as before.
    expect((await open(contractor, file)).statusCode).toBe(200);
  });

  it('is not theirs again when what the holder cleared is reopened', async () => {
    const foreman = await foremanOf(blocked);
    const own = await ownBlocker(foreman);
    const step = async (person: Person, name: string, version: number, body: object) =>
      (await signedIn(person)).request(
        'POST',
        `/api/v1/projects/${PROJECT}/blockers/${own}/${name}`,
        {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'if-match': `"${String(version)}"`,
          'idempotency-key': `"${randomUUID()}"`,
        },
        undefined,
        body,
      );

    const cleared = await step(contractor, 'resolve', 1, {});
    expect(cleared.statusCode, cleared.body).toBe(200);
    const reopened = await step(blocked, 'reopen', 2, { note: 'Still wet' });
    expect(reopened.statusCode, reopened.body).toBe(200);

    expect((await list(foreman, own)).statusCode).toBe(404);
    expect((await photo(foreman, own)).statusCode).toBe(422);
  });

  it('needs the right to raise and the company the blocker was raised by', async () => {
    const foreman = await foremanOf(blocked);
    const own = await ownBlocker(foreman);
    const role = (key: string) =>
      run(
        `update project_member_roles set role_key = $1
         where project_member_id in (select id from project_members where user_id = $2)`,
        [key, foreman.userId],
      );

    await role('surveyor');
    expect((await list(foreman, own)).statusCode).toBe(404);
    await role('foreman');
    expect((await list(foreman, own)).statusCode).toBe(200);
    await run(`update blockers set owner_org_id = $1 where id = $2`, [
      contractor.organisationId,
      own,
    ]);
    expect((await list(foreman, own)).statusCode).toBe(404);
  });
});

describe('a request that names who it was written by', () => {
  const actingAs = (person: Person) => ({
    'x-pm-acting-as': `${person.userId}:${person.organisationId}`,
  });
  const blockersMade = async () =>
    ((await run(`select count(*)::int as made from blockers`, [])).rows[0] as { made: number })
      .made;

  it('is answered for that person', async () => {
    const answer = await raise(contractor, actingAs(contractor));
    expect(answer.statusCode, answer.body).toBe(201);
  });

  it('is refused under the session of another person or company, and nothing is made', async () => {
    const before = await blockersMade();
    for (const writer of [await people.colleague(PROJECT, contractor), blocked]) {
      const answer = await raise(contractor, actingAs(writer));
      expect(answer.statusCode, answer.body).toBe(409);
      expect(answer.json<{ code: string }>().code).toBe('ACTING_AS_CHANGED');
    }
    expect(await blockersMade()).toBe(before);

    const added = await (
      await signedIn(contractor)
    ).request(
      'POST',
      FILES,
      { 'x-pm-csrf': '1', origin: ORIGIN, ...actingAs(blocked) },
      undefined,
      { recordType: 'blocker', recordId: blockerId, ...PHOTO },
    );
    expect(added.statusCode, added.body).toBe(409);
  });
});
