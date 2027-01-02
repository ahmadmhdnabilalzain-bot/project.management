import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BROWSER_CLIENTS,
  BUILT_IN_CLIENTS,
  REALM_FILES,
  type RealmKeycloak,
  startRealmKeycloak,
} from './support/keycloak-realms.js';

/** Pulling the image and importing the realms. */
const START_MS = 240_000;

/**
 * `admin-cli`, `account`, `account-console` and `security-admin-console` are Keycloak's own: a realm gets them unasked, and
 * each may ask for an offline token. The realm files close that, and
 * `scripts/keycloak_offline_access.py` closes it in a realm that exists already.
 */
describe('offline tokens of the built-in clients, against a real Keycloak', () => {
  let keycloak: RealmKeycloak | undefined;

  beforeAll(async () => {
    keycloak = await startRealmKeycloak();
  }, START_MS);

  afterAll(async () => {
    await keycloak?.stop();
  });

  const provider = (): RealmKeycloak => {
    if (keycloak === undefined) throw new Error('Keycloak did not start');
    return keycloak;
  };

  describe.each(REALM_FILES)('the realm $realm, as imported', ({ realm }) => {
    it('refuses admin-cli an offline token for a correct password', async () => {
      const answer = await provider().passwordGrant(realm, 'openid offline_access');

      expect(answer).toEqual({ error: 'invalid_scope' });
    });

    it('still signs admin-cli in without one', async () => {
      const answer = await provider().passwordGrant(realm, 'openid');

      expect(answer).toMatchObject({ scope: expect.stringContaining('openid') as string });
    });

    it.each(BROWSER_CLIENTS)(
      'refuses %s the scope at the authorization address, and only the scope',
      async (client) => {
        const asked = await provider().authorizationAnswer(realm, client, 'openid offline_access');
        const plain = await provider().authorizationAnswer(realm, client, 'openid');

        expect(asked).toBe('invalid_scope');
        expect(plain).toBe('login page');
      },
    );

    it('differs from Keycloak’s own built-in clients in that scope only', async () => {
      const ours = await provider().builtIns(realm);
      const theirs = await provider().builtIns('plain');

      const closed = BUILT_IN_CLIENTS.map((name) => {
        const client = theirs.clients[name];
        expect(client?.optionalClientScopes).toContain('offline_access');
        const scopes = client?.optionalClientScopes.filter((scope) => scope !== 'offline_access');
        return [name, { ...client, optionalClientScopes: scopes }] as const;
      });
      expect(ours).toEqual({ ...theirs, clients: Object.fromEntries(closed) });
    });
  });

  describe('a realm that exists already', () => {
    it('is reported open, is closed once, and stays closed', async () => {
      const before = await provider().passwordGrant('existing', 'openid offline_access');
      expect(before).toMatchObject({
        scope: expect.stringContaining('offline_access') as string,
      });

      const check = await provider().script(['--realm', 'existing']);
      expect(check.status).toBe(1);
      BUILT_IN_CLIENTS.forEach((client) => {
        expect(check.output).toContain(`existing: ${client}: offline_access is in its`);
      });

      expect((await provider().script(['--realm', 'existing', '--apply'])).status).toBe(0);
      expect((await provider().script(['--realm', 'existing'])).status).toBe(0);

      const after = await provider().passwordGrant('existing', 'openid offline_access');
      expect(after).toEqual({ error: 'invalid_scope' });
      const answers = await Promise.all(
        BROWSER_CLIENTS.map((client) =>
          provider().authorizationAnswer('existing', client, 'openid offline_access'),
        ),
      );
      expect(answers).toEqual(BROWSER_CLIENTS.map(() => 'invalid_scope'));
    });

    it('ends an offline token that admin-cli was given before', async () => {
      const old = await provider().passwordGrant('old', 'openid offline_access');
      if (!('refreshToken' in old)) throw new Error('the open realm gave no token');

      const first = await provider().refresh('old', old.refreshToken);
      expect(first).toHaveProperty('refreshToken');
      await provider().script(['--realm', 'old', '--apply']);

      const renewed = await provider().refresh('old', old.refreshToken);
      expect(renewed).toHaveProperty('error');
    });

    it('exits 2, and concludes nothing, for a realm that is not there', async () => {
      const result = await provider().script(['--realm', 'absent']);

      expect(result.status).toBe(2);
      expect(result.output).not.toContain('closed');
    });
  });
});
