import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import {
  SubmittalClarificationService,
  type ClarificationAnswerRequest,
} from './submittal-clarification.service.js';
import type { Submittal } from './submittal.model.js';

// No contractor role of today reads a submittal and may not send one, so no real session reaches
// this refusal. The rule is held here for the day such a role, or a narrower grant, exists.
describe('answering a question on a record one may read and not send', () => {
  it('is refused before anything is written', async () => {
    const insert = vi.fn();
    const reply = vi.fn();
    const service = new SubmittalClarificationService(
      createStub<ConstructorParameters<typeof SubmittalClarificationService>[0]>({
        repository: { find: () => Promise.resolve(createStub<Submittal>({})) },
        engine: { reply },
        idempotency: {
          execute: async (_key, run) =>
            run(createStub<Parameters<typeof run>[0]>({ insert })) as never,
        },
      }),
    );
    const request = createStub<ClarificationAnswerRequest>({
      caller: createStub<Principal>({ tenantId: 't', userId: 'u' }),
      scope: { tenantId: 't', partyOrgId: 'o', participantId: 'p' },
      projectId: 'project',
      submittalId: 'submittal',
      stepId: 'step',
      answer: 'R10.',
      keyHeader: '"key-of-the-answer"',
      access: createStub<ClarificationAnswerRequest['access']>({
        mayView: () => true,
        maySubmit: () => false,
      }),
    });

    await expect(service.answer(request)).rejects.toMatchObject({ status: 403 });
    expect(insert).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });
});
