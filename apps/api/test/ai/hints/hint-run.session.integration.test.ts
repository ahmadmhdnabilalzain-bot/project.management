/**
 * A run of the AI hints from request to reading, with real sessions and the real consumer: the
 * company that asked reads its hints, and no other company can learn that they exist.
 */
import { createHash, randomUUID } from 'node:crypto';
import { aiHintRunRequestedV1, createModuleSwitches, HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defectMarker } from '../../../src/modules/hints/review/fake-review.adapter.js';
import type { Database } from '../../../src/platform/database/database.js';
import { deferredDatabase } from '../../../src/platform/database/deferred-database.js';
import { deferredDocumentJobs } from '../../../src/platform/documents/jobs/deferred-document-jobs.js';
import { systemClock } from '../../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../../support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';
import { type Person, seatsOn } from '../../support/seats.js';
// After the app's own imports: imported first, it changes the order the modules load in.
import { hintConsumers } from '../../../src/modules/hints/hint-consumers.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();
const storage = new InMemoryObjectStorage();
const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** name, party type, project role, company roles */
const PARTIES = [
  ['administrator', 'developer', 'developer_representative', ['tenant_admin']],
  ['contractor', 'main_contractor', 'project_manager', ['organisation_admin']],
  ['consultant', 'supervision_consultant', 'resident_engineer', ['organisation_admin']],
] as const;

async function party(
  partyType: string,
  projectRole: string,
  companyRoles: readonly string[],
  host: Person | undefined,
): Promise<Person> {
  const seats = seatsOn(run, TENANT);
  // A colleague of the host's administrator belongs to the host company.
  const person =
    host === undefined
      ? await seats.seat(PROJECT)
      : await seats.colleague(PROJECT, host, projectRole);
  // The database grants `tenant_admin` in the host company only.
  if (companyRoles.includes('tenant_admin')) {
    await run(`update organisations set tenant_owned = true where id = $1`, [
      person.organisationId,
    ]);
  }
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
    [person.userId, projectRole],
  );
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
    [person.userId, companyRoles],
  );
  return person;
}

const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

async function as(name: string): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who(name).subject);
  return browser;
}

const base = `/api/v1/projects/${PROJECT}`;
const headers = { 'x-pm-csrf': '1', origin: ORIGIN };
const get = async (name: string, url: string) => (await as(name)).request('GET', url);
const ask = async (name: string, revisionId: string, mode = 'pre_submission') =>
  (await as(name)).request(
    'POST',
    `${base}/submittal-revisions/${revisionId}/ai-hint-runs`,
    headers,
    undefined,
    { mode },
  );

/** A draft of the contractor with one scanned PDF holding a planted defect. */
async function draft(reviewer: string): Promise<string> {
  const contractor = who('contractor');
  const owner = contractor.organisationId;
  const [submittalId, revisionId, fileId] = [randomUUID(), randomUUID(), randomUUID()];
  const bytes = Buffer.from(`%PDF-1.7 ${defectMarker('R1-01')}`, 'latin1');
  const prefix = `t/${TENANT}/${PROJECT}`;
  const key = `${prefix}/stored/protected-${fileId}`;
  storage.simulateUpload(key, bytes, 'application/pdf');
  await database.withScope(
    { tenantId: TENANT, projectId: PROJECT, partyOrgId: owner },
    async (tx) => {
      await tx.execute(sql`
        insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
        values (${submittalId}, ${TENANT}, ${PROJECT}, ${owner}, 'mas', ${contractor.userId})`);
      await tx.execute(sql`
        insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id,
          revision_no, title_en)
        values (${revisionId}, ${TENANT}, ${PROJECT}, ${owner}, ${submittalId}, 1, 'Stone')`);
      for (const [type, id] of [
        ['submittal', submittalId],
        ['submittal_revision', revisionId],
      ]) {
        for (const [org, role] of [
          [owner, 'originator'],
          [reviewer, 'reviewer'],
        ]) {
          await tx.execute(
            sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${org}::uuid, ${role}::text)`,
          );
        }
      }
      await tx.execute(sql`
        insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
          uploaded_by, uploaded_org_id, original_filename, declared_content_type, size_bytes,
          storage_key)
        values (${fileId}, ${TENANT}, ${PROJECT}, 'submittal_revision', ${revisionId},
          ${contractor.userId}, ${owner}, 'a.pdf', 'application/pdf', ${bytes.length},
          ${`${prefix}/pending/protected-${fileId}`})`);
      await tx.execute(sql`update grt_attachments set status = 'quarantined',
        sha256 = ${createHash('sha256').update(bytes).digest('hex')}, storage_key = ${key}
        where id = ${fileId}`);
      await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${fileId}`);
      await tx.execute(sql`
        insert into submittal_files (tenant_id, project_id, submittal_revision_id, attachment_id,
          role, created_by)
        values (${TENANT}, ${PROJECT}, ${revisionId}, ${fileId}, 'primary', ${contractor.userId})`);
    },
  );
  return revisionId;
}

/** Runs one queued job as the worker would. */
async function deliver(runId: string): Promise<void> {
  const documents = deferredDocumentJobs();
  documents.bind(storage, 1024 * 1024);
  const workerDatabase = deferredDatabase();
  workerDatabase.bind(database);
  const log = () => undefined;
  const logger = { info: log, warn: log, error: log };
  const switches = createModuleSwitches({ name: 'test', disabledModules: () => [] });
  const [consumer] = hintConsumers(logger, switches, workerDatabase, documents, 'commercial');
  if (!consumer) throw new Error('No consumer.');
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: aiHintRunRequestedV1.type,
      consumer: consumer.name,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'ai_hint_run',
      aggregateId: runId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-hints',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'user', id: who('contractor').userId },
      rulePackVersion: null,
      payload: { run_id: runId, org_id: who('contractor').organisationId },
    },
    keys,
  );
  await runConsumerDelivery({ database, keys, clock: systemClock, logger }, consumer, envelope);
}

async function switchOn(): Promise<void> {
  const put = async (url: string, body: object) => {
    const response = await (
      await as('administrator')
    ).request('PUT', url, { ...headers, 'if-match': '"1"' }, undefined, body);
    expect(response.statusCode, response.body).toBe(200);
  };
  await put('/api/v1/ai-settings/hints', {
    enabled: true,
    acceptStatementVersion: HINTS_STATEMENT_VERSION,
    monthlyBudgetMicroUsd: 50_000_000,
  });
  await put(`${base}/ai-settings/hints`, { enabled: true, guestTermsConfirmed: true });
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(6);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  for (const [name, partyType, projectRole, companyRoles] of PARTIES) {
    people.set(name, await party(partyType, projectRole, companyRoles, undefined));
  }
  app = await startAuthApp({ AI_CLIENT_SECTOR: 'commercial' }, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a run of the hints, through real sessions', () => {
  let revisionId: string;
  let runId: string;
  let hintId: string;

  it('is not there while the hints are off', async () => {
    revisionId = await draft(who('consultant').organisationId);

    const response = await ask('contractor', revisionId);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('is queued for the company whose draft it is, once only', async () => {
    await switchOn();

    const response = await ask('contractor', revisionId);
    expect(response.statusCode, response.body).toBe(200);
    const [first] = response.json<{ data: { id: string; status: string }[] }>().data;
    expect(first).toMatchObject({ status: 'queued' });
    runId = first?.id ?? '';

    const again = await ask('contractor', revisionId);
    expect(again.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([runId]);
  });

  it('is refused to a reviewer with no open step, and to a company with no grant', async () => {
    const early = await ask('consultant', revisionId, 'review');
    const own = await ask('consultant', revisionId);
    const stranger = await ask('administrator', revisionId);

    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'AI_HINT_SUBJECT_STATE_INVALID' });
    expect(own.statusCode, own.body).toBe(422);
    expect([403, 404], stranger.body).toContain(stranger.statusCode);
  });

  it('ends with a hint that shows the clause it rests on', async () => {
    await deliver(runId);

    const done = await get('contractor', `${base}/ai-hint-runs/${runId}`);
    expect(done.json(), done.body).toMatchObject({ status: 'completed', hintCount: 1 });
    const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
    expect(list.statusCode, list.body).toBe(200);
    const { data } = list.json<{ data: { id: string; clauses: object[] }[] }>();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ checkId: 'R1-01', audience: 'uploader' });
    expect(data[0]?.clauses.length).toBeGreaterThan(0);
    hintId = data[0]?.id ?? '';
    const one = await get('contractor', `${base}/ai-hints/${hintId}`);
    expect(one.statusCode, one.body).toBe(200);

    // The same event again writes nothing more.
    await deliver(runId);
    const { rows } = await run('select count(*)::int as hints from ai_hints');
    expect(rows).toEqual([{ hints: 1 }]);
  });

  it('books what the run cost', async () => {
    const { rows } = await run(
      `select spent_micro_usd::int as spent, reserved_micro_usd::int as reserved
         from ai_budget_periods where feature = 'hints'`,
    );

    expect(rows[0]?.spent).toBeGreaterThan(0);
    expect(rows[0]?.reserved).toBe(0);
  });

  it.each(['consultant', 'administrator'])('is unknown to the %s', async (name) => {
    for (const url of [
      `${base}/ai-hint-runs/${runId}`,
      `${base}/ai-hints?submittalRevisionId=${revisionId}`,
      `${base}/ai-hints/${hintId}`,
    ]) {
      const response = await get(name, url);
      // The consultant sees the revision, so its list answers, and holds nothing of another's.
      if (response.statusCode === 200) expect(response.json()).toEqual({ data: [] });
      else expect([403, 404], response.body).toContain(response.statusCode);
    }
  });

  it('keeps the hint out of reach of another company in the database itself', async () => {
    const scope = {
      tenantId: TENANT,
      projectId: PROJECT,
      partyOrgId: who('consultant').organisationId,
    };

    const seen = await database.withScope(scope, async (tx) => {
      const result = await tx.execute(sql`
        select (select count(*) from ai_hints)::int + (select count(*) from ai_hint_runs)::int
             + (select count(*) from ai_hint_clause_refs)::int as rows`);
      return result.rows[0];
    });

    expect(seen).toEqual({ rows: 0 });
  });

  it('shows nothing once the hints are switched off', async () => {
    await run(`update ai_feature_settings set enabled = false where feature = 'hints'`);

    const list = await get('contractor', `${base}/ai-hints?submittalRevisionId=${revisionId}`);
    const one = await get('contractor', `${base}/ai-hints/${hintId}`);

    expect(list.statusCode, list.body).toBe(404);
    expect(one.statusCode, one.body).toBe(404);
  });
});
