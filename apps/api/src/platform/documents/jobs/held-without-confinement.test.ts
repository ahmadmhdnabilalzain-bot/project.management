import { describe, expect, it, vi } from 'vitest';
import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { consumersThisServerCanRun } from './held-without-confinement.js';

const consumers = [
  'documents.canonical-copy',
  'documents.render',
  'documents.dxf-conversion',
  'documents.render-again',
  'notifications.planner',
].map((name) => ({ name }) as ConsumerDefinition);
const names = (list: readonly ConsumerDefinition[]) => list.map(({ name }) => name);

describe('the jobs a worker takes', () => {
  it('are all of them where the programs that read uploads can be confined', async () => {
    const logger = { error: vi.fn() };

    const run = await consumersThisServerCanRun(consumers, logger, () => Promise.resolve(null));

    expect(run.consumers).toEqual(consumers);
    await expect(run.check?.()).resolves.toBeUndefined();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('leave those that read an upload in the queue where they cannot, and say why', async () => {
    const logger = { error: vi.fn() };

    const run = await consumersThisServerCanRun(consumers, logger, () =>
      Promise.resolve('It needs Landlock.'),
    );

    expect(names(run.consumers)).toEqual(['documents.render-again', 'notifications.planner']);
    await expect(run.check?.()).rejects.toThrow('It needs Landlock.');
    expect(logger.error).toHaveBeenCalledWith(
      {
        code: 'CONFINEMENT_UNAVAILABLE',
        held: ['documents.canonical-copy', 'documents.render', 'documents.dxf-conversion'],
      },
      'It needs Landlock. Their jobs stay queued until it can.',
    );
  });

  it('does not look at all where no job reads an upload', async () => {
    const probe = vi.fn();

    await consumersThisServerCanRun(consumers.slice(3), { error: vi.fn() }, probe);

    expect(probe).not.toHaveBeenCalled();
  });
});
