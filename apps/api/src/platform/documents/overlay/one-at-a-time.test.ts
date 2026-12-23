import { describe, expect, it } from 'vitest';
import { oneAtATime } from './one-at-a-time.js';
import type { OverlayCompositor } from './sandbox.js';

function recording() {
  const log: string[] = [];
  const run = async (name: string): Promise<never> => {
    log.push(`start ${name}`);
    await new Promise((resolve) => setImmediate(resolve));
    log.push(`end ${name}`);
    if (name === 'canonicalize') throw new Error('refused');
    return undefined as never;
  };
  const inner: OverlayCompositor = {
    canonicalize: () => run('canonicalize'),
    pageFrames: () => run('frames'),
    compose: () => run('compose'),
  };
  return { log, compositor: oneAtATime(inner) };
}

describe('one compositor for every job', () => {
  it('starts a run only when the one before has ended, also after a failure', async () => {
    const { log, compositor } = recording();
    const bytes = new Uint8Array();

    const failed = expect(compositor.canonicalize(bytes)).rejects.toThrow('refused');
    await Promise.all([failed, compositor.pageFrames(bytes)]);

    expect(log).toEqual(['start canonicalize', 'end canonicalize', 'start frames', 'end frames']);
  });
});
