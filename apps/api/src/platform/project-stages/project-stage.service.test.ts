import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { Database } from '../database/database.js';
import type { IdempotencyService } from '../idempotency/index.js';
import { ProjectStageService, type StageCommand } from './project-stage.service.js';
import type { ProjectStages } from './project-stages.js';

/**
 * The two commands take different bodies over HTTP, so only here can one body be sent to both.
 */
describe('ProjectStageService idempotency fingerprint', () => {
  const body = { evidence: { kind: 'contract', id: 'c1' } };
  const caller = createStub<Principal>({ tenantId: 't', userId: 'u' });
  const command = { caller, projectId: 'p1', key: 'k', body };

  async function fingerprintOf(run: (service: ProjectStageService) => Promise<unknown>) {
    const execute = vi.fn<IdempotencyService['execute']>().mockResolvedValue({
      response: { status: 200, headers: {}, body: null },
      replayed: false,
    });
    await run(
      new ProjectStageService(
        createStub<Database>({}),
        { execute },
        createStub<ProjectStages>({}),
        { info: vi.fn() },
      ),
    );
    return execute.mock.calls[0]?.[0].fingerprint;
  }

  it('differs by project, by body and by command', async () => {
    const mark = (change: Partial<StageCommand<typeof body>>) =>
      fingerprintOf((service) => service.markEarlyWorks({ ...command, ...change }));
    const original = await mark({});
    const others = [
      await mark({ projectId: 'p2' }),
      await mark({ body: { evidence: { kind: 'contract', id: 'c2' } } }),
      await fingerprintOf((service) => service.open(command as never)),
    ];

    expect(await mark({})).toBe(original);
    expect(new Set([original, ...others]).size).toBe(4);
  });
});
