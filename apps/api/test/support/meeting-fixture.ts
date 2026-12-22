import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  meetingDetailSchema,
  type MeetingDetailResponse,
  meetingListSchema,
  problemDetailsSchema,
} from '@pm/contracts';
import type { PartyType, Principal, RoleId } from '@pm/policy';
import { expect } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { ORG_A, PROJECT_A1, seedTenantsAndProjects, TENANT_A } from './authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

// A contractor that chairs, an invited consultant, an uninvited contractor and a company without
// a login, all on one project, and the API in front of a real Postgres as pm_app.

export const INVITED = 'aaaaaaaa-0000-4000-8000-000000000001';
export const OUTSIDER = 'aaaaaaaa-0000-4000-8000-000000000002';
/** Chairs a series of its own, so that removing the invited company is not refused. */
export const SECOND_CHAIR = 'aaaaaaaa-0000-4000-8000-000000000004';
export const RECORD_ONLY = 'aaaaaaaa-0000-4000-8000-000000000003';
export const USERS: Record<string, string> = {
  [ORG_A]: '11111111-1111-4111-8111-111111111111',
  [INVITED]: '11111111-1111-4111-8111-222222222222',
  [OUTSIDER]: '11111111-1111-4111-8111-333333333333',
  [SECOND_CHAIR]: '11111111-1111-4111-8111-444444444444',
};
export const P = `/api/v1/projects/${PROJECT_A1}`;

export let postgres: MigratedPostgres;
export let database: Database;
export let app: NestFastifyApplication;
let caller: Principal;

/** Who the next requests come from. */
export const actAs = (principal: Principal): void => {
  caller = principal;
};

export const principalOf = (
  orgId: string,
  roleId: RoleId = orgId === INVITED ? 'resident_engineer' : 'project_manager',
): Principal => ({
  tenantId: TENANT_A,
  userId: USERS[orgId] ?? '',
  orgId,
  partyType: (orgId === INVITED ? 'consultant' : 'contractor') satisfies PartyType,
  partyTypeId: orgId === INVITED ? 'lead_consultant' : 'main_contractor',
  assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT_A1 } }],
});

/** The first Tuesday at least a week ahead: a working day, never in the past. */
export const tuesday = (weeks = 1): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + ((9 - date.getUTCDay()) % 7) + 7 * weeks);
  return date.toISOString().slice(0, 10);
};

export const series = (code: string, overrides: object = {}) => ({
  code,
  type: 'weekly_progress',
  titleEn: 'Weekly progress meeting',
  recurrenceRrule: 'FREQ=WEEKLY',
  firstDate: tuesday(),
  time: '10:00',
  durationMin: 60,
  venueText: 'Site office',
  invitees: [{ organisationId: INVITED }, { organisationId: RECORD_ONLY }],
  ...overrides,
});

/** A fresh key, as a client sends for each new operation. */
export const newKey = (): string => `"${randomUUID()}"`;
export const post = (url: string, payload: object = {}, ifMatch?: string, key = newKey()) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: { 'idempotency-key': key, ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }) },
  });
export const get = (url: string) => app.inject({ method: 'GET', url });
export const codeOf = (response: { json: () => unknown }) =>
  problemDetailsSchema.parse(response.json()).code;

export async function createSeries(
  code: string,
  overrides: object = {},
): Promise<MeetingDetailResponse> {
  const response = await post(`${P}/meeting-series`, series(code, overrides));
  expect(response.statusCode, response.body).toBe(201);
  return meetingDetailSchema.parse(response.json());
}

/** Runs one command at the meeting's current version and returns the new state. */
export async function run(
  meeting: MeetingDetailResponse,
  step: string,
  payload: object = {},
  method: 'POST' | 'PUT' = 'POST',
): Promise<MeetingDetailResponse> {
  const response = await app.inject({
    method,
    url: `${P}/meetings/${meeting.id}/${step}`,
    payload,
    headers: { 'if-match': `"${meeting.rowVersion}"`, 'idempotency-key': newKey() },
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return meetingDetailSchema.parse(response.json());
}

export const listed = async () =>
  meetingListSchema.parse((await get(`${P}/meetings`)).json()).items.map((item) => item.ref);

export { ORG_A, PROJECT_A1, TENANT_A };

export async function startMeetingApp(): Promise<void> {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  for (const userId of Object.values(USERS)) {
    await postgres.adminPool.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Meeting person')`,
      [userId, TENANT_A],
    );
  }
  for (const [id, name] of [
    [INVITED, 'Invited Consultant'],
    [OUTSIDER, 'Uninvited Contractor'],
    [SECOND_CHAIR, 'Second Chair Contractor'],
    [RECORD_ONLY, 'Paper Only Supplier'],
  ]) {
    await postgres.adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, '{lead_consultant}')`,
      [id, TENANT_A, name],
    );
  }
  // The same invited person also works for the outsider company.
  for (const [userId, orgId] of [
    ...Object.entries(USERS).map(([orgId, userId]) => [userId, orgId]),
    [USERS[INVITED], OUTSIDER],
  ]) {
    await postgres.adminPool.query(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`,
      [TENANT_A, userId, orgId],
    );
  }
  for (const [orgId, partyType, access] of [
    [ORG_A, 'main_contractor', 'user'],
    [INVITED, 'lead_consultant', 'user'],
    [OUTSIDER, 'main_contractor', 'user'],
    [SECOND_CHAIR, 'main_contractor', 'user'],
    [RECORD_ONLY, 'supplier', 'record_only'],
  ]) {
    await postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [TENANT_A, PROJECT_A1, orgId, partyType, access],
    );
  }
  database = postgres.createAppDatabase(5);

  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      withScope: database.withScope.bind(database),
      withTenant: database.withTenant.bind(database),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      Object.assign(request, { principal: caller });
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

export async function stopMeetingApp(): Promise<void> {
  await app.close();
  await postgres.stop();
}

export const request = (method: 'PUT', url: string, payload: object, ifMatch: string) =>
  app.inject({ method, url, payload, headers: { 'if-match': ifMatch } });
