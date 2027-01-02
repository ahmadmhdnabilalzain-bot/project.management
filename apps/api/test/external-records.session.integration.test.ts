/**
 * Certificates and reports of outside bodies (M07-3a, design 04 §2.5), with real sessions: who may
 * record which kind, who reads, who changes, and who may add the file.
 */
import { externalRecordListSchema, externalRecordSchema, type ExternalRecord } from '@pm/contracts';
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
import { type MinioFixture, startMinio } from './support/minio.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
/** Still at appointment: nothing is inspected yet. */
const early = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const URL = '/external-inspection-records';

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let minio: MinioFixture;
let engineer: Person;
let consultant: Person;
let developer: Person;
let rival: Person;
let outsider: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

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

async function company(partyType: string, role: string, project = PROJECT): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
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

async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${key}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);

const report = (recordKind: string, extra: object = {}) => ({
  recordKind,
  issuerName: 'Civil Defence',
  issuedOn: '2026-12-01',
  outcome: 'passed',
  ...extra,
});

async function record(person: Person, body: object): Promise<ExternalRecord> {
  const response = await send(person, 'POST', URL, body);
  expect(response.statusCode, response.body).toBe(201);
  return externalRecordSchema.strict().parse(response.json());
}

/** Whether this person is given a place to upload a file of the record. */
const slot = (person: Person, id: string) =>
  send(person, 'POST', '/attachments', {
    recordType: 'external_record',
    recordId: id,
    filename: 'certificate.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1000,
  });

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR'),
       ($3, $2, 'Villa', 'VIL')`,
    [PROJECT, TENANT, early],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  engineer = await company('main_contractor', 'project_manager');
  consultant = await company('lead_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  outsider = await company('main_contractor', 'project_manager', early);
  minio = await startMinio('pm-external-records');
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
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
  await minio.stop();
});

describe('certificates and reports of outside bodies', () => {
  it('takes an authority certificate from the main contractor alone', async () => {
    const made = await record(engineer, report('authority_certificate'));
    expect(made.ref).toContain('XIR');
    expect(made).toMatchObject({ canEdit: true, handoverPrerequisite: false });

    for (const who of [consultant, developer, rival]) {
      const refused = await send(who, 'POST', URL, report('authority_certificate'));
      expect(refused.statusCode, refused.body).toBe(403);
    }
    expect((await record(consultant, report('lab_report'))).canEdit).toBe(true);
  });

  it('is read by everyone on the project, and by nobody elsewhere', async () => {
    const made = await record(engineer, report('tpi_tag'));
    for (const who of [consultant, developer, rival]) {
      const response = await get(who, `${URL}/${made.id}`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json<ExternalRecord>().canEdit).toBe(false);
    }
    expect((await get(outsider, `${URL}/${made.id}`)).statusCode).toBe(404);
    const listed = await get(developer, `${URL}?recordKind=tpi_tag`);
    const page = externalRecordListSchema.parse(listed.json());
    expect(page.items.map((item) => item.id)).toContain(made.id);
    expect(page.items.every((item) => item.recordKind === 'tpi_tag')).toBe(true);
  });

  it('is changed by the company that recorded it, at the version it read', async () => {
    const made = await record(consultant, report('tpi_report'));
    const { recordKind: _kind, ...body } = report('tpi_report', { outcome: 'failed' });
    const path = `${URL}/${made.id}`;
    expect((await send(engineer, 'PUT', path, body, made.rowVersion)).statusCode).toBe(403);
    const changed = await send(consultant, 'PUT', path, body, made.rowVersion);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<ExternalRecord>().outcome).toBe('failed');
    expect((await send(consultant, 'PUT', path, body, made.rowVersion)).statusCode).toBe(409);
  });

  it('refuses a price, and a reference that is not there or not the caller’s to see', async () => {
    const refused = [
      report('lab_report', { issuerName: 'Fee AED 500' }),
      report('lab_report', { referenceNo: 'AED 12' }),
      report('lab_report', { inspectionRequestId: randomUUID() }),
      report('lab_report', { wbsNodeId: randomUUID() }),
      report('lab_report', { locationNodeId: randomUUID() }),
    ];
    for (const body of refused) {
      const response = await send(engineer, 'POST', URL, body);
      expect(response.statusCode, `${JSON.stringify(body)}: ${response.body}`).toBe(422);
    }
  });

  it('is not written before the project takes inspections, though the route only reads', async () => {
    const response = await (
      await as(outsider)
    ).request(
      'POST',
      `/api/v1/projects/${early}/external-inspection-records`,
      { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
      undefined,
      report('lab_report'),
    );
    expect(response.json<{ code: string }>().code, response.body).toBe('STAGE_GATE_CLOSED');
  });

  it('answers the same for a repeated send and records once', async () => {
    const key = randomUUID();
    const body = report('lab_report');
    const first = await send(engineer, 'POST', URL, body, undefined, key);
    const again = await send(engineer, 'POST', URL, body, undefined, key);
    expect(again.json<ExternalRecord>().id).toBe(first.json<ExternalRecord>().id);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('takes its files from the recording company only', async () => {
    const ofContractor = await record(engineer, report('authority_certificate'));
    const ofConsultant = await record(consultant, report('lab_report'));
    for (const [who, id, status] of [
      [engineer, ofContractor.id, 201],
      [consultant, ofConsultant.id, 201],
      [consultant, ofContractor.id, 403],
      [developer, ofContractor.id, 403],
    ] as const) {
      const response = await slot(who, id);
      expect(response.statusCode, response.body).toBe(status);
    }
    const byRival = await slot(rival, ofContractor.id);
    // The rival holds `wir:create` of its own: the record is closed to every other company.
    expect(byRival.statusCode, byRival.body).toBe(422);
  });
});
