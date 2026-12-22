import { randomUUID } from 'node:crypto';
import { MAX_SESSION_PROJECTS } from '@pm/contracts';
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

describe('a person with more seats than the limit', () => {
  it('lends no role beyond the limit, and says so with counts only', async () => {
    const warn = vi.fn();
    const seat = (index: number) => ({
      tenantId,
      userId,
      projectId: randomUUID(),
      participantId: randomUUID(),
      organisationId: userId,
      partyType: 'main_contractor',
      accessMode: 'user',
      participantStatus: 'active',
      membershipStatus: 'active',
      locationPaths: new Map(),
      roles: [
        {
          roleKey: index < MAX_SESSION_PROJECTS ? 'quantity_surveyor' : 'hr_officer',
          abacConditions: {},
        },
      ],
    });
    const seats = Array.from({ length: MAX_SESSION_PROJECTS + 1 }, (_, index) => seat(index));
    const source = new SessionPrincipalSource({
      access: {
        requireActive: () =>
          Promise.resolve({ hash: 'h', record: { activeTenantId: tenantId, identityId: 'i' } }),
      },
      identities: { findUserIdInTenant: () => Promise.resolve(userId) },
      participations: {
        findProfile: () =>
          Promise.resolve({ organisations: [{ organisationId: userId, name: 'Org' }] }),
        listSeats: () => Promise.resolve([]),
        findCompanyGrant: () => Promise.resolve(null),
        listParticipations: () => Promise.resolve(seats),
      },
      database: { withTenant: (_t: string, fn: (tx: unknown) => unknown) => fn({}) },
      audit: {},
      publicOrigin: 'https://app.example.test',
      ipPepper: 'pepper-pepper-pepper',
      log: { warn },
    } as unknown as ConstructorParameters<typeof SessionPrincipalSource>[0]);
    const request = {
      method: 'GET',
      headers: { cookie: '__Host-pm_sid=abc' },
      params: {},
      ip: '203.0.113.1',
      id: 'r',
    } as unknown as PrincipalRequest;

    await source.authenticate(request, { ownData: false, company: false, reference: true });

    expect(request.referenceSeats).toHaveLength(MAX_SESSION_PROJECTS);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { seats: MAX_SESSION_PROJECTS + 1, limit: MAX_SESSION_PROJECTS },
      expect.any(String),
    );
  });
});
