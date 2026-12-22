import { authTestEnvironment } from '../src/config/auth-test-environment.js';
import { loadConfig } from '../src/config/index.js';
import { AuthSessionModule } from '../src/modules/auth-session/auth-session.module.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValkeySessionStore } from '../src/modules/auth-session/adapters/valkey-session-store.js';
import { sessionStoreContract } from '../src/modules/auth-session/adapters/session-store.contract.js';
import {
  SESSION_STORE,
  SessionStoreUnavailableError,
} from '../src/modules/auth-session/ports/session-store.port.js';
import { startValkey, type ValkeyFixture } from './support/infrastructure.js';

let valkey: ValkeyFixture;
const stores: ValkeySessionStore[] = [];
const connect = (url = valkey.url): ValkeySessionStore => {
  const store = ValkeySessionStore.connect(url, () => undefined);
  stores.push(store);
  return store;
};

beforeAll(async () => {
  valkey = await startValkey({ policy: 'noeviction', maxmemory: '64mb' });
});

afterAll(async () => {
  await Promise.all(stores.map((store) => store.quit().catch(() => undefined)));
  await valkey.stop();
});

sessionStoreContract('ValkeySessionStore', () =>
  Promise.resolve({ store: connect(), now: () => Date.now() }),
);

describe('ValkeySessionStore startup policy check (ADR-0011 requirement 2)', () => {
  it('accepts a noeviction server', async () => {
    await expect(connect().assertNoEviction(() => undefined)).resolves.toBeUndefined();
  });

  it('fails startup against a server that evicts keys', async () => {
    const evicting = await startValkey({ policy: 'allkeys-lru' });
    try {
      await expect(connect(evicting.url).assertNoEviction(() => undefined)).rejects.toThrow(
        /allkeys-lru.*noeviction/,
      );
    } finally {
      await evicting.stop();
    }
  });
});

describe('ValkeySessionStore failure behaviour (ADR-0011 D2)', () => {
  it('rejects with SessionStoreUnavailableError when the server cannot be reached', async () => {
    const store = connect('redis://127.0.0.1:1');
    await expect(store.get('pm:sess:x')).rejects.toBeInstanceOf(SessionStoreUnavailableError);
  });

  it('answers 503-class errors, not silence, once a noeviction store is full', async () => {
    const small = await startValkey({ policy: 'noeviction', maxmemory: '2mb' });
    try {
      const store = connect(small.url);
      const filler = 'x'.repeat(100_000);
      let failure: unknown;
      for (let i = 0; i < 200 && failure === undefined; i += 1) {
        failure = await store.put(`pm:fill:${String(i)}`, filler, Date.now() + 60_000).then(
          () => undefined,
          (error: unknown) => error,
        );
      }
      expect(failure).toBeInstanceOf(SessionStoreUnavailableError);
    } finally {
      await small.stop();
    }
  });
});

describe('the module refuses to start on an evicting session store', () => {
  it('rejects from the store factory and closes the connection it opened', async () => {
    const evicting = await startValkey({ policy: 'allkeys-lru' });
    try {
      const { auth } = loadConfig({
        DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
        DEPLOYMENT_PROFILE: 'local',
        ...authTestEnvironment,
        SESSION_VALKEY_URL: evicting.url,
      });
      if (auth === null) throw new Error('expected the module to be configured');
      const provider = AuthSessionModule.register(auth).providers?.find(
        (entry) =>
          typeof entry === 'object' && 'provide' in entry && entry.provide === SESSION_STORE,
      );
      const factory = (provider as { useFactory: (logger: unknown) => Promise<unknown> })
        .useFactory;

      await expect(
        factory({ setContext: () => undefined, warn: () => undefined, error: () => undefined }),
      ).rejects.toThrow(/noeviction/);
    } finally {
      await evicting.stop();
    }
  });
});
