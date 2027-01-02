import { describe, expect, it } from 'vitest';
import { Api } from './api';
import { discover } from './installation';
import { MemoryStore } from './memory-store';
import { Session } from './session';
import { accessTokenFor, fakeFetch, INSTALLATION, json } from './testing';

// An address must not be able to pass a request, and the token on it, to another one.
describe('no request of the app follows a redirect', () => {
  it('neither when connecting, signing in nor calling', async () => {
    const { fetch, calls } = fakeFetch(({ url }) =>
      json(
        url.endsWith('/mobile/installation')
          ? INSTALLATION
          : url.endsWith('/token')
            ? { access_token: accessTokenFor('a'), refresh_token: 'r', expires_in: 300 }
            : {},
      ),
    );
    const session = new Session({
      installation: INSTALLATION,
      secrets: new MemoryStore(),
      fetch,
      now: () => 0,
    });

    await discover(fetch, INSTALLATION.origin, '0.1.0');
    await session.redeem({ code: 'c', codeVerifier: 'v', redirectUri: 'app:/callback' });
    await new Api({ installation: INSTALLATION, session, fetch }).call('/v1/x', null, {
      method: 'POST',
    });

    expect(calls.map((call) => call.redirect)).toEqual(['error', 'error', 'error']);
  });
});
