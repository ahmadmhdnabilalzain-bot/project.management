import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

const COMPOSE_FILE = new URL('../../../../infra/docker/docker-compose.yml', import.meta.url);

/** The tests start what the dev stack pins, so there is one definition to upgrade. */
export function devStackKeycloak(): string {
  const reference = /^\s*image:\s*(\S*keycloak\S+)$/m.exec(readFileSync(COMPOSE_FILE, 'utf8'))?.[1];
  if (reference === undefined) {
    throw new Error('The compose file pins no Keycloak image');
  }
  return reference;
}

const PORT = 8080;
export const REDIRECT_URI = 'https://app.example.test/api/auth/callback';
export const CLIENT_ID = 'pm-web';
const USERNAME = 'sara';

export interface KeycloakFixture {
  readonly issuer: string;
  readonly clientSecret: string;
  /** Signs the test user in through the real login form; returns the authorization code. */
  authorize(authorizationUrl: string): Promise<string>;
  /** A browser that keeps the provider's cookies: the same session asked again. */
  browser(): { authorize(authorizationUrl: string): Promise<string> };
  /** An administrator ends one session, as in the admin console. */
  endSession(sid: string): Promise<void>;
  /** The next logout token the provider posts to the back-channel URL. */
  nextLogoutToken(): Promise<string>;
  stop(): Promise<void>;
}

/** Catches what the provider posts to the client's back-channel URL. */
async function logoutReceiver() {
  const received: string[] = [];
  const waiting: ((token: string) => void)[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const token = new URLSearchParams(body).get('logout_token') ?? '';
      const waiter = waiting.shift();
      if (waiter === undefined) received.push(token);
      else waiter(token);
      response.writeHead(200).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    next: (): Promise<string> => {
      const token = received.shift();
      return token === undefined
        ? new Promise((resolve) => waiting.push(resolve))
        : Promise.resolve(token);
    },
    close: () =>
      new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

/** A realm with one confidential client and one user. Passwords are made per run. */
function realm(clientSecret: string, password: string, backchannelUrl: string): string {
  return JSON.stringify({
    realm: 'pm',
    enabled: true,
    accessTokenLifespan: 300,
    // As the dev and demo realms: the names step-up compares.
    attributes: { 'acr.loa.map': JSON.stringify({ 'pm-password': 1, 'pm-mfa': 2 }) },
    // Rotation with reuse detection, as ADR-0011 expects of the realm.
    revokeRefreshToken: true,
    refreshTokenMaxReuse: 0,
    clients: [
      {
        clientId: CLIENT_ID,
        enabled: true,
        publicClient: false,
        secret: clientSecret,
        standardFlowEnabled: true,
        redirectUris: [REDIRECT_URI],
        attributes: {
          'pkce.code.challenge.method': 'S256',
          'backchannel.logout.url': backchannelUrl,
          'backchannel.logout.session.required': 'true',
        },
      },
    ],
    users: [
      {
        username: USERNAME,
        enabled: true,
        email: 'sara@example.test',
        emailVerified: true,
        firstName: 'Sara',
        lastName: 'Test',
        credentials: [{ type: 'password', value: password, temporary: false }],
      },
    ],
  });
}

async function ok(response: Response, what: string): Promise<Response> {
  if (!response.ok) {
    throw new Error(`${what} answered ${String(response.status)}: ${await response.text()}`);
  }
  return response;
}

export async function startKeycloak(): Promise<KeycloakFixture> {
  const clientSecret = randomBytes(24).toString('base64url');
  const password = randomBytes(18).toString('base64url');
  const adminPassword = randomBytes(18).toString('base64url');
  const receiver = await logoutReceiver();
  // Nothing to stop if the container fails to start, but the receiver must not stay open.
  const container: StartedTestContainer = await new GenericContainer(devStackKeycloak())
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({
      KC_BOOTSTRAP_ADMIN_USERNAME: 'admin',
      KC_BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    })
    .withExtraHosts([{ host: 'host.docker.internal', ipAddress: 'host-gateway' }])
    .withCopyContentToContainer([
      {
        content: realm(
          clientSecret,
          password,
          `http://host.docker.internal:${String(receiver.port)}/backchannel`,
        ),
        target: '/opt/keycloak/data/import/pm.json',
      },
    ])
    .withExposedPorts(PORT)
    .withWaitStrategy(Wait.forHttp('/realms/pm', PORT))
    .withStartupTimeout(180_000)
    .start()
    .catch(async (error: unknown) => {
      await receiver.close();
      throw error;
    });
  const base = `http://${container.getHost()}:${String(container.getMappedPort(PORT))}`;

  function providerBrowser() {
    const jar = new Map<string, string>();
    const keep = (response: Response) => {
      for (const line of response.headers.getSetCookie()) {
        const [pair = ''] = line.split(';');
        const eq = pair.indexOf('=');
        jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    };
    const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    return {
      async authorize(authorizationUrl: string): Promise<string> {
        const page = await fetch(authorizationUrl, {
          redirect: 'manual',
          headers: { cookie: cookie() },
        });
        keep(page);
        let location = page.headers.get('location');
        if (location === null) {
          await ok(page, 'The login page');
          const action = /action="([^"]+)"/.exec(await page.text())?.[1]?.replaceAll('&amp;', '&');
          if (action === undefined) throw new Error('The login page had no form');
          const posted = await fetch(action, {
            method: 'POST',
            redirect: 'manual',
            headers: { cookie: cookie(), 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ username: USERNAME, password }),
          });
          keep(posted);
          location = posted.headers.get('location');
        }
        const code = new URL(location ?? base).searchParams.get('code');
        if (code === null) throw new Error('Sign-in ended with no code');
        return code;
      },
    };
  }

  return {
    issuer: `${base}/realms/pm`,
    clientSecret,
    authorize: (authorizationUrl) => providerBrowser().authorize(authorizationUrl),
    browser: providerBrowser,
    async endSession(sid) {
      const granted = await ok(
        await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
          method: 'POST',
          body: new URLSearchParams({
            grant_type: 'password',
            client_id: 'admin-cli',
            username: 'admin',
            password: adminPassword,
          }),
        }),
        'The admin sign-in',
      );
      const { access_token: token } = (await granted.json()) as { access_token: string };
      await ok(
        await fetch(`${base}/admin/realms/pm/sessions/${sid}`, {
          method: 'DELETE',
          headers: { authorization: `Bearer ${token}` },
        }),
        'Ending the session',
      );
    },
    nextLogoutToken: () => receiver.next(),
    async stop() {
      await container.stop();
      await receiver.close();
    },
  };
}
