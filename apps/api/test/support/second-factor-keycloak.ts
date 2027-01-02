/**
 * A real Keycloak started from the realm file a client installation is set up with, and a browser
 * that walks its sign-in pages. The image is the one the dev stack pins.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

const REPOSITORY = '../../../../';
const path = (relative: string) =>
  fileURLToPath(new URL(`${REPOSITORY}${relative}`, import.meta.url));

const PORT = 8080;
const REALM = 'pm';
const STARTUP_MS = 180_000;
export const PUBLIC_ORIGIN = 'https://app.example.test';
export const REDIRECT_URI = `${PUBLIC_ORIGIN}/api/auth/callback`;
export const WEB_CLIENT_ID = 'pm-web';
export const ADMIN_CLIENT_ID = 'pm-identity-admin';

/** The factor the realm's policy describes: TOTP, HMAC-SHA1, six digits, thirty seconds. */
const PERIOD_SECONDS = 30;
const DIGITS = 6;
const MS_PER_SECOND = 1000;
/** RFC 4226: the counter is eight bytes; four are read where the last nibble points. */
const COUNTER_BYTES = 8;
const OFFSET_MASK = 0x0f;
const SIGN_MASK = 0x7fffffff;
const DECIMAL = 10;
const CLIENT_KEY_BYTES = 24;
const PASSWORD_BYTES = 18;

/** The compose file's Keycloak `image:` line; not the line of another image. */
const KEYCLOAK_IMAGE = /^\s*image:\s*(\S*keycloak\S+)$/m;
/** The id of a form, e.g. `<form class="x" id="kc-form">`; nothing in `<div id="a">`. */
const FORM_ID = /<form[^>]*\sid="([^"]+)"/;
/** Where a form posts, e.g. `<form action="https://id/x">`; nothing in `<a href="x">`. */
const FORM_ACTION = /<form[^>]*\saction="([^"]+)"/;
/** A hidden input, e.g. `<input type="hidden" name="a">`; not `<input type="text">`. */
const HIDDEN_INPUT = /<input[^>]*type="hidden"[^>]*>/g;
/** The name of an input, e.g. `name="totpSecret"`; nothing in `data-name=x`. */
const INPUT_NAME = /\sname="([^"]*)"/;
/** The value of an input, e.g. `value="abc"`; nothing in `value=abc`. */
const INPUT_VALUE = /\svalue="([^"]*)"/;

/** The code an authenticator app shows, `periodsAhead` windows from now. */
export function totp(secret: string, periodsAhead = 0): string {
  const counter = Buffer.alloc(COUNTER_BYTES);
  counter.writeBigUInt64BE(
    BigInt(Math.floor(Date.now() / MS_PER_SECOND / PERIOD_SECONDS) + periodsAhead),
  );
  const digest = createHmac('sha1', Buffer.from(secret, 'utf8')).update(counter).digest();
  const offset = digest.readUInt8(digest.length - 1) & OFFSET_MASK;
  const value = (digest.readUInt32BE(offset) & SIGN_MASK) % DECIMAL ** DIGITS;
  return String(value).padStart(DIGITS, '0');
}

function devStackKeycloak(): string {
  const compose = readFileSync(path('infra/docker/docker-compose.yml'), 'utf8');
  const reference = KEYCLOAK_IMAGE.exec(compose)?.[1];
  if (reference === undefined) throw new Error('The compose file pins no Keycloak image');
  return reference;
}

const ENTITIES: Readonly<Record<string, string>> = { '&#x3d;': '=', '&#61;': '=', '&amp;': '&' };

/** One pass, so that a text escaped twice is not read back twice. */
const unescape = (text: string) =>
  text.replaceAll(/&(?:#x3d|#61|amp);/g, (entity) => ENTITIES[entity] ?? entity);

/** What the provider answered: one of its pages, or the way back to the app. */
/** One choice of the "try another way" page: its value, and the heading shown for it. */
const CHOICE =
  /name="authenticationExecution" value="([^"]+)">\s*<\/form>[\s\S]*?<h2[^>]*>([^<]*)<\/h2>/g;

export class ProviderPage {
  constructor(
    readonly html: string,
    readonly location: string | null,
  ) {}

  /** The authorization code, when the sign-in is over. */
  get code(): string | null {
    return this.location === null ? null : new URL(this.location).searchParams.get('code');
  }

  get formId(): string | null {
    return FORM_ID.exec(this.html)?.[1] ?? null;
  }

  get action(): string {
    const action = FORM_ACTION.exec(this.html)?.[1];
    if (action === undefined) throw new Error(`No form on the page: ${this.location ?? this.html}`);
    return unescape(action);
  }

  get hiddenFields(): Record<string, string> {
    const inputs = this.html.match(HIDDEN_INPUT) ?? [];
    return Object.fromEntries(
      inputs.map((input) => [
        INPUT_NAME.exec(input)?.[1] ?? '',
        unescape(INPUT_VALUE.exec(input)?.[1] ?? ''),
      ]),
    );
  }

  /** The value of the "try another way" choice whose text matches. */
  choice(text: RegExp): string {
    const found = [...this.html.matchAll(CHOICE)].find(([, , label = '']) => text.test(label));
    if (found === undefined) throw new Error(`No such choice on the page: ${this.html}`);
    return found[1] ?? '';
  }

  has(field: string): boolean {
    return this.html.includes(`name="${field}"`);
  }
}

export interface ProviderBrowser {
  open(url: string): Promise<ProviderPage>;
  submit(page: ProviderPage, fields: Record<string, string>): Promise<ProviderPage>;
}

function providerBrowser(): ProviderBrowser {
  const jar = new Map<string, string>();
  const visit = async (url: string, body?: URLSearchParams): Promise<ProviderPage> => {
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
      ...(body === undefined ? {} : { body }),
    });
    response.headers.getSetCookie().forEach((line) => {
      const [pair = ''] = line.split(';');
      const equals = pair.indexOf('=');
      jar.set(pair.slice(0, equals), pair.slice(equals + 1));
    });
    const location = response.headers.get('location');
    // The provider's own redirects are followed; the one back to the app is the answer.
    if (location !== null && !location.startsWith(REDIRECT_URI)) return visit(location);
    return new ProviderPage(location === null ? await response.text() : '', location);
  };
  return {
    open: (url) => visit(url),
    submit: (page, fields) => visit(page.action, new URLSearchParams(fields)),
  };
}

/** The host as the provider's container reaches it. */
const HOST_NAME = 'host.docker.internal';

/** Stands where the API stands for back-channel logout: keeps whose sessions it was told to end. */
async function logoutListener() {
  const subjects: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const token = new URLSearchParams(Buffer.concat(chunks).toString()).get('logout_token');
      const [, payload = ''] = (token ?? '').split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString() || '{}') as {
        readonly sub?: string;
      };
      if (claims.sub !== undefined) subjects.push(claims.sub);
      response.end();
    });
  });
  // Every interface: the provider calls from its container's own network.
  await new Promise<void>((listening) => server.listen(0, '0.0.0.0', listening));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port to listen on');
  return {
    url: `http://${HOST_NAME}:${String(address.port)}/api/auth/backchannel-logout`,
    subjects,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export interface RealmUser {
  readonly id: string;
  readonly username: string;
  readonly password: string;
}

export async function startClientRealm() {
  const webKey = randomBytes(CLIENT_KEY_BYTES).toString('base64url');
  const adminKey = randomBytes(CLIENT_KEY_BYTES).toString('base64url');
  const bootstrap = randomBytes(PASSWORD_BYTES).toString('base64url');
  const logouts = await logoutListener();
  const startContainer = (): Promise<StartedTestContainer> =>
    new GenericContainer(devStackKeycloak())
      .withCommand(['start-dev', '--import-realm'])
      .withExtraHosts([{ host: HOST_NAME, ipAddress: 'host-gateway' }])
      .withEnvironment({
        KC_BOOTSTRAP_ADMIN_USERNAME: 'admin',
        KC_BOOTSTRAP_ADMIN_PASSWORD: bootstrap,
        PM_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        PM_BACKCHANNEL_LOGOUT_URL: logouts.url,
        PM_OIDC_CLIENT_SECRET: webKey,
        PM_IDENTITY_ADMIN_SECRET: adminKey,
      })
      .withCopyFilesToContainer([
        {
          source: path('infra/docker/keycloak/client/pm-realm.json'),
          target: '/opt/keycloak/data/import/pm-realm.json',
        },
      ])
      .withCopyDirectoriesToContainer([
        {
          source: path('infra/docker/keycloak/themes/mubinflow'),
          target: '/opt/keycloak/themes/mubinflow',
        },
      ])
      .withExposedPorts(PORT)
      .withWaitStrategy(Wait.forHttp(`/realms/${REALM}`, PORT))
      .withStartupTimeout(STARTUP_MS)
      .start();
  // A provider that does not start must not leave the listener holding the run open.
  const container = await startContainer().catch((error: unknown) => {
    logouts.close();
    throw error;
  });
  const url = `http://${container.getHost()}:${String(container.getMappedPort(PORT))}`;

  /** A call of the provider's own administrator, to arrange and to look. */
  async function admin(method: string, at: string, body?: object): Promise<Response> {
    const granted = await fetch(`${url}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: 'admin',
        password: bootstrap,
      }),
    });
    const { access_token: token } = (await granted.json()) as { access_token: string };
    const response = await fetch(`${url}/admin/realms/${REALM}${at}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw new Error(`${method} ${at} answered ${String(response.status)}`);
    }
    return response;
  }

  return {
    url,
    realm: REALM,
    issuer: `${url}/realms/${REALM}`,
    webKey,
    adminKey,
    browser: providerBrowser,
    async addUser(username: string): Promise<RealmUser> {
      const password = randomBytes(PASSWORD_BYTES).toString('base64url');
      const created = await admin('POST', '/users', {
        username,
        enabled: true,
        email: `${username}@example.test`,
        emailVerified: true,
        firstName: 'Test',
        lastName: 'Person',
        credentials: [{ type: 'password', value: password, temporary: false }],
      });
      const id = created.headers.get('location')?.split('/').at(-1);
      if (id === undefined) throw new Error('The provider named no new user');
      return { id, username, password };
    },
    async person(userId: string): Promise<{ email?: string; firstName?: string }> {
      return (await (await admin('GET', `/users/${userId}`)).json()) as { email?: string };
    },
    async credentialTypes(userId: string): Promise<string[]> {
      const response = await admin('GET', `/users/${userId}/credentials`);
      return ((await response.json()) as { type: string }[]).map(({ type }) => type).sort();
    },
    /** The people the provider has told the application to sign out, by subject. */
    loggedOut: (): readonly string[] => logouts.subjects,
    async stop() {
      try {
        await container.stop();
      } finally {
        logouts.close();
      }
    },
  };
}

export type ClientRealm = Awaited<ReturnType<typeof startClientRealm>>;
