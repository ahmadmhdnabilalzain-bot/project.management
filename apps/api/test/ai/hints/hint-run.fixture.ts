import { createNotificationTypeRegistry } from '../../../src/modules/platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from '../../../src/modules/platform/notifications/domain/record-describers.js';
import { notificationPlanner } from '../../../src/modules/platform/notifications/planner/notification-planner.js';
import {
  describeHintChecks,
  HINT_CHECK_RECORD_TYPE,
  hintCheckSuppressedNotification,
} from '../../../src/modules/hints/monitoring/check.notifications.js';
import { InMemoryEventMetrics } from '../../../src/platform/events/observability/ports.js';
/**
 * One project with an administrator, a contractor and a consultant who sign in for real, and the
 * worker that runs a queued job. Shared by the tests of a run.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  aiHintCheckSuppressedV1,
  aiHintRunRequestedV1,
  createModuleSwitches,
  HINTS_STATEMENT_VERSION,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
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

export const TENANT = randomUUID();
export const PROJECT = randomUUID();

export let fixture: MigratedPostgres;
export let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();
export const storage = new InMemoryObjectStorage();
const keys = new InMemoryEventKeys();
keys.rotateTo('k1');

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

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

export const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

export async function as(name: string): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(who(name).subject);
  return browser;
}

export const base = `/api/v1/projects/${PROJECT}`;
export const headers = { 'x-pm-csrf': '1', origin: ORIGIN };
export const get = async (name: string, url: string) => (await as(name)).request('GET', url);
export const ask = async (name: string, revisionId: string, mode = 'pre_submission') =>
  (await as(name)).request(
    'POST',
    `${base}/submittal-revisions/${revisionId}/ai-hint-runs`,
    headers,
    undefined,
    { mode },
  );

/** A draft of the contractor with one scanned PDF holding a planted defect. */
export async function draft(reviewer: string): Promise<string> {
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
export async function deliver(runId: string, attempt = 1): Promise<void> {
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
  await runConsumerDelivery({ database, keys, clock: systemClock, logger }, consumer, envelope, {
    attempt,
  });
}

/** The notices of checks that switched themselves off, planned as the worker would. */
export async function deliverCheckNotices(): Promise<void> {
  const workerDatabase = deferredDatabase();
  workerDatabase.bind(database);
  const log = () => undefined;
  const logger = { info: log, warn: log, error: log };
  const planner = notificationPlanner({
    types: createNotificationTypeRegistry([hintCheckSuppressedNotification]),
    describers: createRecordDescribers(
      [HINT_CHECK_RECORD_TYPE],
      [[HINT_CHECK_RECORD_TYPE, describeHintChecks(workerDatabase)]],
    ),
    switches: createModuleSwitches({ name: 'test', disabledModules: () => [] }),
    logger,
    metrics: new InMemoryEventMetrics(),
  });
  const { rows } = await run(
    `select id, aggregate_id, payload from outbox_event
     where tenant_id = $1 and event_type = 'ai_hint_check.suppressed.v1'`,
    [TENANT],
  );
  for (const row of rows as {
    id: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
  }[]) {
    const envelope = await signEnvelope(
      {
        eventId: row.id,
        eventType: aiHintCheckSuppressedV1.type,
        consumer: planner.name,
        tenantId: TENANT,
        projectId: null,
        aggregateType: 'ai_hint_check',
        aggregateId: row.aggregate_id,
        aggregateVersion: 1,
        occurredAt: new Date().toISOString(),
        correlationId: 'req-hints',
        causationId: null,
        traceparent: null,
        tracestate: null,
        actor: { type: 'system', id: null },
        rulePackVersion: null,
        payload: row.payload,
      },
      keys,
    );
    await runConsumerDelivery({ database, keys, clock: systemClock, logger }, planner, envelope, {
      attempt: 1,
    });
  }
}

export async function switchOn(): Promise<void> {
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

export async function startHintWorld(): Promise<void> {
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
}

export async function stopHintWorld(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}
