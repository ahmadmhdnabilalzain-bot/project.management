import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { companyRolesFor, type CompanySeat, type Principal } from '@pm/policy';
import { expect } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { seedStaffDocumentCatalogue } from '../../src/modules/staff-documents/index.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { PrincipalRequest } from '../../src/platform/authz/index.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

/** The real app over a migrated database with two seeded tenants. */

export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const HOST_ORG = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
export const GUEST_ORG = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
export const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
export const BASE = '/api/v1/compliance';

export const admin = (tenantId = TENANT): Principal => ({
  userId: USER,
  tenantId,
  orgId: HOST_ORG,
  partyType: 'developer',
  hostTenant: true,
  assignments: [{ roleId: 'tenant_admin', scope: { level: 'tenant' } }],
});
export const organisationAdmin = (orgId: string, hostTenant: boolean): Principal => ({
  userId: USER,
  tenantId: TENANT,
  orgId,
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  hostTenant,
  assignments: [{ roleId: 'organisation_admin', scope: { level: 'tenant' } }],
});

/** Who calls, and whether the audit store is down. Each test file resets it before a test. */
export const session: { principal: Principal; failAudit: boolean } = {
  principal: admin(),
  failAudit: false,
};
function companySeatOf(principal: Principal): CompanySeat {
  const hostTenant = principal.hostTenant === true;
  const partyTypeId = principal.partyTypeId ?? principal.partyType;
  return {
    userId: principal.userId,
    tenantId: principal.tenantId,
    orgId: principal.orgId,
    hostTenant,
    partyTypes: [{ id: partyTypeId, class: principal.partyType }],
    roles: companyRolesFor(
      hostTenant,
      principal.assignments
        .filter((assignment) => assignment.scope.level === 'tenant')
        .map((assignment) => assignment.roleId),
    ),
  };
}

export let postgres: MigratedPostgres;
export let provisioning: Database;
let app: NestFastifyApplication;

export interface Reply {
  readonly status: number;
  readonly etag: string | undefined;
  readonly link: string | undefined;
  readonly body: Body;
}

/** The union of the fields these tests read from the routes' bodies. */
export interface Body {
  readonly id: string;
  readonly code: string;
  readonly staffRoleId: string;
  readonly rowVersion: number;
  readonly reevaluation?: unknown;
  readonly data: readonly Body[];
  readonly page: { readonly nextCursor: string | null };
  readonly subjectKind: string;
}

export async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options: { body?: object; headers?: Record<string, string> } = {},
): Promise<Reply> {
  const response = await app.inject({
    method,
    url: `${BASE}${path}`,
    headers: options.headers ?? {},
    ...(options.body === undefined ? {} : { payload: options.body }),
  });
  return {
    status: response.statusCode,
    etag: response.headers.etag,
    link: response.headers.link as string | undefined,
    body: response.json<Body>(),
  };
}

export const post = (path: string, body: object, key: string = randomUUID()) =>
  call('POST', path, { body, headers: { 'idempotency-key': `"${key}"` } });
export const patch = (path: string, version: number, body: object) =>
  call('PATCH', path, { body, headers: { 'if-match': `"${String(version)}"` } });
export const remove = (path: string, version: number) =>
  call('DELETE', path, { headers: { 'if-match': `"${String(version)}"` } });

export async function scalar<T>(text: string, values: unknown[] = []): Promise<T> {
  const result = await postgres.adminPool.query<{ value: T }>(text, values);
  return result.rows[0]?.value as T;
}

export const count = (table: string, where = 'true', values: unknown[] = []) =>
  scalar<number>(`select count(*)::int as value from ${table} where ${where}`, values);
export const events = (requirementId: string) =>
  postgres.adminPool
    .query<{ change: string; version: number }>(
      `select payload->>'change_kind' as change, aggregate_version::int as version
         from outbox_event where aggregate_id = $1 order by seq`,
      [requirementId],
    )
    .then((result) => result.rows);
export const audits = (recordId: string) =>
  postgres.adminPool
    .query<{ action: string }>(`select action from audit_event where record_id = $1 order by seq`, [
      recordId,
    ])
    .then((result) => result.rows.map((row) => row.action));
export const roleId = (code: string, tenant = TENANT) =>
  scalar<string>(`select id as value from staff_role where tenant_id = $1 and code = $2`, [
    tenant,
    code,
  ]);
export const typeId = (code: string) =>
  scalar<string>(`select id as value from document_type where tenant_id = $1 and code = $2`, [
    TENANT,
    code,
  ]);
export const roleVersion = (code: string) =>
  scalar<Date | null>(
    `select requirements_changed_at as value from staff_role where tenant_id = $1 and code = $2`,
    [TENANT, code],
  );
export const settingsColumn = (column: string) =>
  scalar<Date | null>(`select ${column} as value from compliance_settings where tenant_id = $1`, [
    TENANT,
  ]);

/** The name does not repeat the code: random hex can hold "aed", which the money guard refuses. */
export const newType = (code: string, over: object = {}) => ({
  code,
  nameEn: 'A type of document',
  nameAr: 'نوع',
  subjectKind: 'person',
  domain: 'training',
  statusCategory: 'competency',
  sensitivity: 'S1',
  health: false,
  hasNumber: false,
  numberRequired: false,
  hasExpiry: true,
  defaultAlertOffsetsDays: [30],
  alertAudience: ['hr_officer'],
  emirateProfile: 'any',
  legalBasis: 'practice',
  ...over,
});

/** A fresh tenant row for `crane_operator` with its own type, so tests do not share rows. */
export async function craneRow(severity = 'advisory') {
  const type = await post('/document-types', newType(`T-${randomUUID().slice(0, 8)}`));
  expect(type.status, JSON.stringify(type.body)).toBe(201);
  const staffRoleId = await roleId('crane_operator');
  const created = await post('/requirements', {
    staffRoleId,
    documentTypeId: type.body.id,
    severity,
    emirateProfile: 'any',
    appliesToRegime: 'any',
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return { type: type.body, row: created.body };
}

export async function startHarness(): Promise<void> {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  await adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Admin')`,
    [USER, TENANT],
  );
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $3, 'Host', '{developer}'), ($2, $3, 'Guest', '{main_contractor}')`,
    [HOST_ORG, GUEST_ORG, TENANT],
  );
  await adminPool.query(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active'), ($1, $2, $4, 'active')`,
    [TENANT, USER, HOST_ORG, GUEST_ORG],
  );
  provisioning = new Database(adminPool, 10_000, { requireRestrictedRole: false });
  for (const tenant of [TENANT, OTHER_TENANT]) {
    await provisioning.withTenant(tenant, (tx) => seedStaffDocumentCatalogue(tx, tenant));
  }
  const config = testConfig();
  const database = postgres.createAppDatabase(4);
  const writer = new AuditWriter();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      withScope: database.withScope.bind(database),
      withTenant: database.withTenant.bind(database),
    })
    .overrideProvider(AuditWriter)
    .useValue({
      record: (...args: Parameters<AuditWriter['record']>) =>
        session.failAudit ? Promise.reject(new Error('audit store down')) : writer.record(...args),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const signedIn = request as PrincipalRequest;
      signedIn.principal = session.principal;
      // What the session source resolves on a company route: the chosen company and its roles.
      signedIn.company = companySeatOf(session.principal);
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}

export async function stopHarness(): Promise<void> {
  await app.close();
  await postgres.stop();
}

export function resetSession(): void {
  session.principal = admin();
  session.failAudit = false;
}
