import { afterEach, describe, expect, it, vi } from 'vitest';
import { type StoppableProvider, stopProvider } from './stop-provider.js';

afterEach(() => vi.restoreAllMocks());

function counter() {
  let count = 0;
  return {
    countFailure: () => {
      count += 1;
    },
    failuresOf: () => count,
  };
}

async function stop(provider: StoppableProvider) {
  const emit = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  const failures = counter();
  await stopProvider('trace', provider, failures);
  return { warnings: emit.mock.calls.map((call) => String(call[0])), count: failures.failuresOf() };
}

const ok = () => Promise.resolve();
const down = () => Promise.reject(new TypeError('connect ECONNREFUSED 10.0.0.9:4318 token=canary'));

describe('stopping one provider', () => {
  it('says nothing when the flush and the shutdown succeed', async () => {
    await expect(stop({ forceFlush: ok, shutdown: ok })).resolves.toEqual({
      warnings: [],
      count: 0,
    });
  });

  it('still shuts down after a failed flush, counts once and names only the class', async () => {
    const shutdown = vi.fn(down);
    const result = await stop({ forceFlush: down, shutdown });
    expect(shutdown).toHaveBeenCalledOnce();
    expect(result).toEqual({
      warnings: ['telemetry shutdown failed (trace, TypeError); unsent data was dropped'],
      count: 1,
    });
  });
});
