import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devStackKeycloak } from './support/keycloak.js';

/**
 * What ends the phone app's offline sign-in (ADR-0021), asked of a real Keycloak with the phone
 * client exactly as the realm file defines it. The phone keeps working after anything not listed.
 */
const REALM_FILE = new URL(
  '../../../infra/docker/keycloak/import/pm-dev-realm.json',
  import.meta.url,
);
const PORT = 8080;
const USERNAME = 'site.person';
const password = randomBytes(18).toString('base64url');
const adminPassword = randomBytes(18).toString('base64url');

interface PhoneClient {
  clientId: string;
  redirectUris: string[];
  attributes?: Record<string, string>;
}

function realmClient(clientId: string): PhoneClient {
  const realm = JSON.parse(readFileSync(REALM_FILE, 'utf8')) as { clients: PhoneClient[] };
  const client = realm.clients.find((one) => one.clientId === clientId);
  if (client === undefined) throw new Error(`The realm file has no client ${clientId}`);
  return client;
}

const client = realmClient('pm-mobile');
// The web's client as the file has it, with a secret of this run in place of the file's.
const webClient = { ...realmClient('pm-web'), secret: randomBytes(24).toString('base64url') };
const redirectUri = client.redirectUris[0] ?? '';
// The phone's client with a life of seconds, to see that the limit of the file is one.
const SHORT_LIFE_SECONDS = 12;
const shortClient = {
  ...client,
  clientId: 'pm-mobile-short',
  attributes: {
    ...client.attributes,
    'client.offline.session.max.lifespan': String(SHORT_LIFE_SECONDS),
  },
};
let container: StartedTestContainer | undefined;
let base = '';

const post = (url: string, form: Record<string, string>) =>
  fetch(url, { method: 'POST', body: new URLSearchParams(form) });
const realmUrl = (path: string) => `${base}/realms/pm/protocol/openid-connect/${path}`;

async function admin(method: string, path: string, body?: unknown): Promise<Response> {
  const granted = await post(`${base}/realms/master/protocol/openid-connect/token`, {
    grant_type: 'password',
    client_id: 'admin-cli',
    username: 'admin',
    password: adminPassword,
  });
  const { access_token: token } = (await granted.json()) as { access_token: string };
  const response = await fetch(`${base}/admin/realms/pm${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${path} answered ${String(response.status)}`);
  return response;
}

const userId = async () => {
  const found = (await (await admin('GET', `/users?username=${USERNAME}`)).json()) as {
    id: string;
  }[];
  return found[0]?.id ?? '';
};

/** The phone's browser: it keeps the provider's cookies between sign-ins. */
function browser() {
  const jar = new Map<string, string>();
  const ask = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, {
      ...init,
      redirect: 'manual',
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
      },
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    return response;
  };

  return async ({
    prompt,
    scope = 'openid offline_access',
    clientId = client.clientId,
  }: { prompt?: 'login'; scope?: string; clientId?: string } = {}) => {
    const verifier = randomBytes(32).toString('base64url');
    const url = new URL(realmUrl('auth'));
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...(prompt === undefined ? {} : { prompt }),
    }).toString();
    let response = await ask(url.toString());
    let askedForPassword = false;
    if (response.headers.get('location') === null) {
      askedForPassword = true;
      const action = /action="([^"]+)"/.exec(await response.text())?.[1];
      if (action === undefined) throw new Error('The sign-in page had no form');
      response = await ask(action.replaceAll('&amp;', '&'), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: USERNAME, password }).toString(),
      });
    }
    const code = new URL(response.headers.get('location') ?? base).searchParams.get('code');
    if (code === null) throw new Error('Sign-in ended with no code');
    const tokens = await post(realmUrl('token'), {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    const { refresh_token: refreshToken } = (await tokens.json()) as { refresh_token: string };
    return { refreshToken, askedForPassword };
  };
}

/** One renewal: the next refresh token, or null where the sign-in is over. */
async function renew(refreshToken: string, clientId = client.clientId): Promise<string | null> {
  const response = await post(realmUrl('token'), {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
  });
  const body = (await response.json()) as { refresh_token?: string; error?: string };
  if (response.ok) return body.refresh_token ?? null;
  expect(body).toMatchObject({ error: 'invalid_grant' });
  return null;
}

/** Whether the phone could still get a new access token with what it holds. */
const stillWorks = async (refreshToken: string) => (await renew(refreshToken)) !== null;

beforeAll(async () => {
  container = await new GenericContainer(devStackKeycloak())
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({
      KC_BOOTSTRAP_ADMIN_USERNAME: 'admin',
      KC_BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    })
    .withCopyContentToContainer([
      {
        target: '/opt/keycloak/data/import/pm.json',
        content: JSON.stringify({
          realm: 'pm',
          enabled: true,
          // As every realm of the product: a refresh token is spent on first use.
          revokeRefreshToken: true,
          refreshTokenMaxReuse: 0,
          clients: [client, shortClient, webClient],
          users: [
            {
              username: USERNAME,
              enabled: true,
              email: 'site.person@example.test',
              emailVerified: true,
              firstName: 'Site',
              lastName: 'Person',
              realmRoles: ['offline_access'],
              credentials: [{ type: 'password', value: password, temporary: false }],
            },
          ],
        }),
      },
    ])
    .withExposedPorts(PORT)
    .withWaitStrategy(Wait.forHttp('/realms/pm', PORT))
    .withStartupTimeout(180_000)
    .start();
  base = `http://${container.getHost()}:${String(container.getMappedPort(PORT))}`;
}, 240_000);

afterAll(async () => {
  await container?.stop();
});

describe('the offline sign-in of the phone app', () => {
  it('ends when the app sends its refresh token to the logout endpoint, as at sign-out', async () => {
    const signIn = browser();
    const { refreshToken } = await signIn();

    const response = await post(realmUrl('logout'), {
      client_id: client.clientId,
      refresh_token: refreshToken,
    });

    expect(response.status).toBe(204);
    expect(await stillWorks(refreshToken)).toBe(false);
  });

  it('asks for the password although the browser is still signed in', async () => {
    const signIn = browser();
    // As the web app in the same browser: an offline sign-in alone leaves nothing behind.
    await signIn({ scope: 'openid' });

    expect((await signIn()).askedForPassword).toBe(false);
    await signIn({ scope: 'openid' });
    expect((await signIn({ prompt: 'login' })).askedForPassword).toBe(true);
  });

  // The console's "Sign out" makes this same call: a lost phone.
  it('ends when an administrator signs the person out', async () => {
    const { refreshToken } = await browser()();

    await admin('POST', `/users/${await userId()}/logout`);

    expect(await stillWorks(refreshToken)).toBe(false);
  });

  // Rotation is on for the whole realm, so a reply lost on a bad signal costs the sign-in.
  it('is lost with a lost refresh reply, and a new sign-in works again', async () => {
    const signIn = browser();
    const { refreshToken } = await signIn();
    expect(await stillWorks(refreshToken)).toBe(true);

    expect(await stillWorks(refreshToken)).toBe(false);

    const again = await signIn({ prompt: 'login' });
    expect(await stillWorks(again.refreshToken)).toBe(true);
  });

  // No realm-wide switch is needed for this on the pinned image; a new image is asked again.
  it('is over after its longest life, however often it was renewed', async () => {
    expect(client.attributes?.['client.offline.session.max.lifespan']).toBe('2592000');
    const started = Date.now();
    let token: string | null = (await browser()({ clientId: shortClient.clientId })).refreshToken;

    token = await renew(token, shortClient.clientId);
    expect(token).not.toBeNull();
    while (token !== null && Date.now() - started < SHORT_LIFE_SECONDS * 3000) {
      await new Promise((done) => setTimeout(done, 3000));
      token = await renew(token, shortClient.clientId);
    }

    expect(token).toBeNull();
    expect(Date.now() - started).toBeGreaterThan(SHORT_LIFE_SECONDS * 1000 - 3000);
    // One more renewal interval and time to answer; not the twice that a renewed life would give.
    expect(Date.now() - started).toBeLessThan(SHORT_LIFE_SECONDS * 1000 + 9000);
  }, 90_000);

  // A sign-out that found no signal is sent later, perhaps after the person is back.
  it('of a new sign-in survives the late sign-out of the one before', async () => {
    const signIn = browser();
    const before = (await signIn()).refreshToken;
    const after = (await signIn({ prompt: 'login' })).refreshToken;

    const response = await post(realmUrl('logout'), {
      client_id: client.clientId,
      refresh_token: before,
    });

    expect(response.status).toBe(204);
    expect(await stillWorks(after)).toBe(true);
  });

  it('is not given to the web client', async () => {
    const ask = async (scope: string) => {
      const url = new URL(realmUrl('auth'));
      url.search = new URLSearchParams({
        client_id: webClient.clientId,
        redirect_uri: webClient.redirectUris[0] ?? '',
        response_type: 'code',
        scope,
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      return fetch(url, { redirect: 'manual' });
    };

    // Both scopes the web asks for reach the sign-in page.
    expect((await ask('openid')).status).toBe(200);
    expect((await ask('openid email')).status).toBe(200);
    const offline = await ask('openid offline_access');
    expect(offline.headers.get('location')).toContain('error=invalid_scope');
  });

  it('does not end when only the password is reset, so signing out is the step', async () => {
    const { refreshToken } = await browser()();

    await admin('PUT', `/users/${await userId()}/reset-password`, {
      type: 'password',
      value: password,
      temporary: false,
    });

    expect(await stillWorks(refreshToken)).toBe(true);
  });
});
