/** Resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Holds each caller until `parties` have arrived, or until `timeoutMs` passes.
 *
 * Race tests put one in front of the write of every competing request, so all
 * of them have read the same state before any of them writes. If the code under
 * test serialises the requests (a lock), the second one never arrives, and the
 * timeout lets the first proceed instead of deadlocking the test.
 */
export function createBarrier(parties: number, timeoutMs: number): () => Promise<void> {
  let arrived = 0;
  let open: () => void = () => undefined;
  const everyoneHere = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= parties) {
      open();
    }
    await Promise.race([everyoneHere, delay(timeoutMs)]);
  };
}

/** A promise that settles when `release` is called, plus a signal that someone is waiting on it. */
export function createGate() {
  let release: () => void = () => undefined;
  let reach: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  return {
    /** Called by the held code: announces arrival and waits for `release`. */
    hold: async () => {
      reach();
      await released;
    },
    reached,
    release,
  };
}

/** `'blocked'` when `work` has not settled within `ms`, otherwise `'settled'` (whether it resolved or rejected). */
export async function settlesWithin(
  work: Promise<unknown>,
  ms: number,
): Promise<'blocked' | 'settled'> {
  const settled = (async () => {
    await Promise.allSettled([work]);
    return 'settled' as const;
  })();
  const timedOut = (async () => {
    await delay(ms);
    return 'blocked' as const;
  })();
  return Promise.race([settled, timedOut]);
}
