import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { PrincipalRequest } from '../../../platform/authz/index.js';
import { SessionPrincipalSource } from './session-principal-source.js';

const tenantId = randomUUID();
const userId = randomUUID();
const projectId = randomUUID();

function sourceFor(roleKeys: string[]) {
  const warn = vi.fn();
  const source = new SessionPrincipalSource({
    access: {
      requireActive: () =>
        Promise.resolve({ hash: 'h', record: { activeTenantId: tenantId, identityId: 'i' } }),
    },
    identities: { findUserIdInTenant: () => Promise.resolve(userId) },
    participations: {
      loadParticipation: () =>
        Promise.resolve({
          tenantId,
          userId,
          projectId,
          participantId: randomUUID(),
          organisationId: randomUUID(),
          partyType: 'main_contractor',
          accessMode: 'user',
          participantStatus: 'active',
          membershipStatus: 'active',
          locationPaths: new Map(),
          roles: roleKeys.map((roleKey) => ({ roleKey, abacConditions: {} })),
        }),
    },
    database: { withTenant: (_t: string, fn: (tx: unknown) => unknown) => fn({}) },
    audit: {},
    publicOrigin: 'https://app.example.test',
    ipPepper: 'pepper-pepper-pepper',
    log: { warn },
  } as unknown as ConstructorParameters<typeof SessionPrincipalSource>[0]);
  const call = () =>
    source.authenticate(
      {
        method: 'GET',
        headers: { cookie: '__Host-pm_sid=abc' },
        params: { projectId },
        ip: '203.0.113.1',
        id: 'r',
      } as unknown as PrincipalRequest,
      { ownData: false, company: false, reference: false },
    );
  return { call, warn };
}

describe('roles that cannot be applied', () => {
  it('are logged once per process and role, however many requests carry them', async () => {
    const { call, warn } = sourceFor(['mystery_role', 'project_manager']);

    await call();
    await call();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ roleKeys: ['mystery_role'] }, expect.any(String));
  });
});
