import { describe, expect, it } from 'vitest';
import { SessionStoreUnavailableError } from '../ports/session-store.port.js';
import { InMemorySessionStore } from './in-memory-session-store.js';
import { sessionStoreContract } from './session-store.contract.js';

sessionStoreContract('InMemorySessionStore', () => {
  const store = new InMemorySessionStore();
  return Promise.resolve({ store, now: () => Date.now() });
});

describe('InMemorySessionStore failure mode', () => {
  it('rejects every call with the one unavailable error until healed', async () => {
    const store = new InMemorySessionStore();
    store.failWith(new Error('connection refused'));

    await expect(store.get('k')).rejects.toBeInstanceOf(SessionStoreUnavailableError);
    await expect(store.put('k', 'v', Date.now() + 1000)).rejects.toMatchObject({ status: 503 });

    store.failWith(null);
    await expect(store.get('k')).resolves.toBeNull();
  });
});
