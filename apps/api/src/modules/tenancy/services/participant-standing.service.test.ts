import { describe, expect, it } from 'vitest';
import { ParticipantStandingService } from './participant-standing.service.js';

/** The route's permission is the first wall. This is the second, for any other caller. */
describe('who may suspend a company or take it back', () => {
  const service = new ParticipantStandingService(
    ...([] as unknown as ConstructorParameters<typeof ParticipantStandingService>),
  );
  const actor = {
    tenantId: 't',
    userId: 'u',
    orgId: 'o',
    isHostAdmin: false,
    isHostCompany: true,
  };
  const change = { projectId: 'p', participantId: 'a', reason: 'r' };

  it.each(['suspendIn', 'reinstateIn'] as const)(
    '%s refuses all but the host administrator, before anything is read',
    async (step) => {
      await expect(service[step](null as never, actor, change)).rejects.toMatchObject({
        status: 403,
      });
    },
  );
});

// The lead consultant's move locks the project row; an audit write holds the tenant's audit lock.
describe('the order of locks when several parts move', () => {
  it('writes the audit only after every part has moved', async () => {
    const calls: string[] = [];
    const part = (id: string) => ({
      id,
      organisationId: 'o',
      status: 'suspended',
      suspensionId: 's',
      version: 2,
    });
    const stubs = [
      {
        transitionIn: (_tx: unknown, _context: unknown, id: string) => {
          calls.push(`move ${id}`);
          return Promise.resolve(part(id));
        },
      },
      { lockProject: () => Promise.resolve([part('a'), part('lead')]) },
      { participation: () => Promise.resolve(part('a')) },
      {},
      { emit: () => Promise.resolve('event') },
      {
        record: (_tx: unknown, entry: { recordId: string }) => {
          calls.push(`audit ${entry.recordId}`);
          return Promise.resolve();
        },
      },
      { info: () => undefined },
    ] as unknown as ConstructorParameters<typeof ParticipantStandingService>;
    const actor = {
      tenantId: 't',
      userId: 'u',
      orgId: 'h',
      isHostAdmin: true,
      isHostCompany: true,
    };

    await new ParticipantStandingService(...stubs).reinstateIn(null as never, actor, {
      projectId: 'p',
      participantId: 'a',
      reason: 'r',
    });

    expect(calls).toEqual(['move a', 'move lead', 'audit a', 'audit lead']);
  });
});
