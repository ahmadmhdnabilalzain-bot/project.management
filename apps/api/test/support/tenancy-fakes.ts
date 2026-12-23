import type { Organisation, Participant, ProjectMember, User } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import { type Mock, vi } from 'vitest';
import type { ActorContext } from '../../src/modules/tenancy/domain/actor-context.js';
import type { Database } from '../../src/platform/database/database.js';
import type { RequestScope } from '../../src/platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';

export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ACTOR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ID_1 = '11111111-1111-4111-8111-111111111111';
export const ID_2 = '22222222-2222-4222-8222-222222222222';
export const ID_3 = '33333333-3333-4333-8333-333333333333';
export const ID_4 = '44444444-4444-4444-8444-444444444444';

export const context: ActorContext = { tenantId: TENANT, actorUserId: ACTOR };

/** A Database whose `withTenant` runs `fn` with a stub transaction and records the tenant it was given. */
export function createFakeDatabase() {
  const tenants: string[] = [];
  // `execute` answers no rows: the raw statements of a service find nothing to refuse.
  const transaction = createStub<TenantTransaction>({
    execute: () => Promise.resolve({ rows: [] }),
  });
  const database = createStub<Database>({
    client: createStub<Database['client']>({}),
    withTenant: (tenantId: string, fn: (tx: TenantTransaction) => Promise<unknown>) => {
      tenants.push(tenantId);
      return fn(transaction);
    },
    withScope: (scope: RequestScope, fn: (tx: TenantTransaction) => Promise<unknown>) => {
      tenants.push(scope.tenantId);
      return fn(transaction);
    },
  });
  return { database, tenants, transaction };
}

export function createFakeLogger(): { logger: PinoLogger; info: Mock; warn: Mock } {
  const info = vi.fn();
  const warn = vi.fn();
  // `debug`: the person-key service a test builds on this logger may use it.
  return { logger: createStub<PinoLogger>({ info, warn, debug: vi.fn() }), info, warn };
}

/** A Postgres unique violation as Drizzle surfaces it: an Error whose `cause` carries the pg fields. */
export function uniqueViolation(constraint: string): Error {
  return new Error('Failed query', {
    cause: Object.assign(new Error('duplicate'), { code: '23505', constraint }),
  });
}

/** A Postgres foreign-key violation as Drizzle surfaces it. */
export function foreignKeyViolation(constraint: string): Error {
  return new Error('Failed query', {
    cause: Object.assign(new Error('violates foreign key'), { code: '23503', constraint }),
  });
}

const NOW = '2026-12-07T10:00:00.000Z';
const envelope = { createdAt: NOW, updatedAt: NOW, version: 1, deletedAt: null };

export const organisationFixture = (overrides: Partial<Organisation> = {}): Organisation => ({
  id: ID_1,
  tenantId: TENANT,
  legalNameEn: 'Acme Contracting LLC',
  legalNameAr: null,
  tradeLicenceNo: null,
  licenceExpiry: null,
  emirate: null,
  trn: null,
  partyTypes: ['main_contractor'],
  parentOrgId: null,
  ...envelope,
  ...overrides,
});

export const userFixture = (overrides: Partial<User> = {}): User => ({
  id: ID_2,
  tenantId: TENANT,
  identityId: null,
  displayName: 'Sara',
  locale: 'en',
  mobile: null,
  mfaStatus: 'not_enrolled',
  ...envelope,
  ...overrides,
});

export const participantFixture = (overrides: Partial<Participant> = {}): Participant => ({
  id: ID_3,
  tenantId: TENANT,
  projectId: ID_4,
  organisationId: ID_1,
  partyType: 'main_contractor',
  partyClass: 'contractor',
  tier: 'execution',
  accessMode: 'user',
  specialism: null,
  authorityKind: null,
  status: 'invited',
  invitedBy: ACTOR,
  contractReference: null,
  shortCode: 'ICL',
  ...envelope,
  ...overrides,
});

export const projectMemberFixture = (overrides: Partial<ProjectMember> = {}): ProjectMember => ({
  id: ID_4,
  tenantId: TENANT,
  projectId: ID_4,
  userId: ID_2,
  participantId: ID_3,
  ...envelope,
  ...overrides,
});
