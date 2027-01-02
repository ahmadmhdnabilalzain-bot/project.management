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
