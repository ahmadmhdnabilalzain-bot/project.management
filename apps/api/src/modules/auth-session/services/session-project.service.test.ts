import { randomUUID } from 'node:crypto';
import { MAX_SESSION_PROJECTS } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ActiveSession } from './session-access.service.js';
import { SessionProjectService } from './session-project.service.js';

const organisationId = randomUUID();
const session = {
  hash: 'h',
  record: { activeTenantId: randomUUID(), userId: randomUUID() },
} as unknown as ActiveSession;
const caller = { ipHash: 'ip', requestId: 'r' };

function serviceWith(options: { seats?: number; chosen?: boolean }) {
  const seats = Array.from({ length: options.seats ?? 0 }, () => ({
    projectId: randomUUID(),
    projectName: 'P',
    projectCode: null,
    organisationId,
    partyType: 'main_contractor',
    accessMode: 'user',
    participantStatus: 'active',
    membershipStatus: 'active',
  }));
  const tombstone = vi.fn(() => Promise.resolve('admin'));
  return new SessionProjectService({
    participations: {
      findProfile: () =>
        Promise.resolve({
          displayName: 'Person',
          locale: 'en',
          organisations: [{ organisationId, name: 'Org' }],
        }),
      listSeats: () => Promise.resolve(seats),
    },
    database: { withTenant: (_t: string, fn: (tx: unknown) => unknown) => fn({}) },
    sessions: {
      chooseOrganisation: () => Promise.resolve(options.chosen ?? true),
      revocationReason: tombstone,
    },
    removed: {},
  } as unknown as ConstructorParameters<typeof SessionProjectService>[0]);
}

describe('choosing a company', () => {
  it('answers 401 when the session was ended meanwhile', async () => {
    const service = serviceWith({ chosen: false });

    await expect(service.chooseOrganisation(session, caller, organisationId)).rejects.toMatchObject(
      { status: 401, code: 'SESSION_REVOKED' },
    );
  });
});

describe('the project list', () => {
  it('holds up to its stated bound', async () => {
    const service = serviceWith({ seats: MAX_SESSION_PROJECTS });

    await expect(service.list(session, caller)).resolves.toHaveLength(MAX_SESSION_PROJECTS);
  });

  it('fails rather than cut the list silently', async () => {
    const service = serviceWith({ seats: MAX_SESSION_PROJECTS + 1 });

    await expect(service.list(session, caller)).rejects.toThrow(/more than 500 seats/);
  });
});
