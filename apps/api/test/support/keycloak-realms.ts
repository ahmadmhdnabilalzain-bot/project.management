import { execFile, type ExecException } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GenericContainer, Wait } from 'testcontainers';
import { devStackKeycloak } from './keycloak.js';

/** The realm files of the repository, as Keycloak imports them (their users made per run). */
const root = new URL('../../../../', import.meta.url);
export const REALM_FILES = [
  'infra/docker/keycloak/import/pm-dev-realm.json',
  'infra/docker/keycloak/demo/pm-demo-realm.json',
  'infra/story/realm/pm-story-realm.json',
].map((path) => {
  const text = readFileSync(new URL(path, root), 'utf8');
  return { path, realm: (JSON.parse(text) as { realm: string }).realm, text };
});

export const BUILT_IN_CLIENTS = [
  'admin-cli',
  'account',
  'account-console',
  'security-admin-console',
] as const;

/** Those a browser signs in to: they give no token for a password alone. */
export const BROWSER_CLIENTS = ['account', 'account-console', 'security-admin-console'] as const;

const SCRIPT = fileURLToPath(new URL('scripts/keycloak_offline_access.py', root));
const PORT = 8080;
const PASSWORD_BYTES = 18;
const CLIENT_SECRET_BYTES = 24;
const PKCE_BYTES = 32;
const STARTUP_MS = 180_000;
const HTTP_OK = 200;
const USERNAME = 'probe';
/** Realms with nothing declared: what Keycloak does by itself. */
const UNTOUCHED = ['plain', 'existing', 'old'];

type Grant = { scope: string; refreshToken: string } | { error: string };

interface BuiltInClient {
  optionalClientScopes: string[];
  [field: string]: unknown;
}

export interface RealmKeycloak {
  passwordGrant(realm: string, scope: string): Promise<Grant>;
  refresh(realm: string, refreshToken: string): Promise<Grant>;
  /** What the authorization address answers before anybody signs in. */
  authorizationAnswer(realm: string, clientId: string, scope: string): Promise<string>;
  /** The built-in clients, their roles and the default roles, without what differs by realm. */
  builtIns(realm: string): Promise<{
    clients: Record<string, BuiltInClient | undefined>;
    roles: unknown;
    defaultRoles: string[];
  }>;
  script(args: string[]): Promise<{ status: number; output: string }>;
  stop(): Promise<void>;
}

/** -1 when the script could not be run or was killed. */
function exitStatus(error: ExecException | null): number {
  if (error === null) return 0;
  return typeof error.code === 'number' ? error.code : -1;
}

/** Keeps the clients and roles of a realm file; the users are replaced by one with a new password. */
function forTest(text: string, password: string): string {
  const realm = JSON.parse(text) as Record<string, unknown> & { realm: string };
  return JSON.stringify({ ...realm, users: [probeUser(realm.realm, password)] });
}

function probeUser(realm: string, password: string): object {
  return {
    username: USERNAME,
    enabled: true,
    email: 'probe@example.test',
    emailVerified: true,
    firstName: 'Probe',
    lastName: 'Test',
    // Named: an imported user is given no default role.
    realmRoles: ['offline_access', `default-roles-${realm}`],
    credentials: [{ type: 'password', value: password, temporary: false }],
  };
}

/** Ids and secrets are new per realm, and the realm's name stands in addresses. */
function comparable(value: unknown, realm: string): unknown {
  if (Array.isArray(value)) {
    return value
      .map((entry) => comparable(entry, realm))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (typeof value === 'string') return value.replace(`/${realm}/`, '/<realm>/');
  if (typeof value !== 'object' || value === null) return value;
  const ignored = new Set([
    'id',
    'secret',
    'containerId',
    'client.secret.creation.time',
    // Filled in by the import where Keycloak itself leaves them out; neither changes a sign-in.
    'nodeReRegistrationTimeout',
    'post.logout.redirect.uris',
  ]);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !ignored.has(key))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, comparable(entry, realm)]),
  );
}

export async function startRealmKeycloak(): Promise<RealmKeycloak> {
  const password = randomBytes(PASSWORD_BYTES).toString('base64url');
  const adminPassword = randomBytes(PASSWORD_BYTES).toString('base64url');
  const realms = [
    ...REALM_FILES.map(({ realm, text }) => ({ realm, content: forTest(text, password) })),
    ...UNTOUCHED.map((realm) => ({
      realm,
      content: JSON.stringify({ realm, enabled: true, users: [probeUser(realm, password)] }),
    })),
  ];
  const container = await new GenericContainer(devStackKeycloak())
    .withEnvironment({
      KC_BOOTSTRAP_ADMIN_USERNAME: 'admin',
      KC_BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
      // What the demo and story files read as they are imported; no test uses them.
      DEMO_OIDC_CLIENT_SECRET: randomBytes(CLIENT_SECRET_BYTES).toString('base64url'),
      DEMO_WEB_ORIGIN: 'https://app.example.test',
      DEMO_API_HOSTPORT: 'api.example.test:443',
      STORY_OIDC_CLIENT_KEY: randomBytes(CLIENT_SECRET_BYTES).toString('base64url'),
    })
    .withCopyContentToContainer(
      realms.map(({ realm, content }) => ({
        content,
        target: `/opt/keycloak/data/import/${realm}-realm.json`,
      })),
    )
    .withCommand(['start-dev', '--import-realm'])
    .withExposedPorts(PORT)
    .withWaitStrategy(Wait.forHttp('/realms/old', PORT))
    .withStartupTimeout(STARTUP_MS)
    .start();
  const base = `http://${container.getHost()}:${String(container.getMappedPort(PORT))}`;
  const protocol = (realm: string) => `${base}/realms/${realm}/protocol/openid-connect`;

  async function token(realm: string, form: Record<string, string>): Promise<Grant> {
    const response = await fetch(`${protocol(realm)}/token`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: 'admin-cli', ...form }),
    });
    const body = (await response.json()) as {
      error?: string;
      scope?: string;
      refresh_token?: string;
    };
    if (body.scope === undefined || body.refresh_token === undefined) {
      return { error: body.error ?? `status ${String(response.status)}` };
    }
    return { scope: body.scope, refreshToken: body.refresh_token };
  }

  async function admin<T>(path: string): Promise<T> {
    const signIn = await fetch(`${protocol('master')}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: 'admin',
        password: adminPassword,
      }),
    });
    const { access_token: bearer } = (await signIn.json()) as { access_token: string };
    const response = await fetch(`${base}/admin/realms/${path}`, {
      headers: { authorization: `Bearer ${bearer}` },
    });
    if (!response.ok) throw new Error(`${path} answered ${String(response.status)}`);
    return (await response.json()) as T;
  }

  return {
    passwordGrant: (realm, scope) =>
      token(realm, { grant_type: 'password', username: USERNAME, password, scope }),

    refresh: (realm, refreshToken) =>
      token(realm, { grant_type: 'refresh_token', refresh_token: refreshToken }),

    async authorizationAnswer(realm, clientId, scope) {
      const query = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri:
          clientId === 'security-admin-console'
            ? `${base}/admin/${realm}/console/`
            : `${base}/realms/${realm}/account/`,
        scope,
        state: 'probe',
        code_challenge: randomBytes(PKCE_BYTES).toString('base64url'),
        code_challenge_method: 'S256',
      });
      const response = await fetch(`${protocol(realm)}/auth?${query.toString()}`, {
        redirect: 'manual',
      });
      const location = response.headers.get('location');
      if (location !== null) return new URL(location).searchParams.get('error') ?? location;
      return response.status === HTTP_OK ? 'login page' : `status ${String(response.status)}`;
    },

    async builtIns(realm) {
      const all = await admin<{ id: string; clientId: string }[]>(`${realm}/clients`);
      const clients: Record<string, BuiltInClient> = {};
      const roles: Record<string, unknown> = {};
      await Promise.all(
        BUILT_IN_CLIENTS.map(async (name) => {
          const client = all.find((entry) => entry.clientId === name);
          if (client === undefined) throw new Error(`${realm} has no ${name}`);
          clients[name] = comparable(client, realm) as BuiltInClient;
          const path = `${realm}/clients/${client.id}/roles`;
          const own = await admin<{ id: string; name: string; composite: boolean }[]>(path);
          const withParts = await Promise.all(
            own.map(async (role) => ({
              name: role.name,
              parts: role.composite
                ? await admin<{ name: string }[]>(`${realm}/roles-by-id/${role.id}/composites`)
                : [],
            })),
          );
          roles[name] = comparable(
            withParts.map((role) => [role.name, role.parts.map((part) => part.name).sort()]),
            realm,
          );
        }),
      );
      const defaults = await admin<{ name: string }[]>(
        `${realm}/roles/default-roles-${realm}/composites`,
      );
      return { clients, roles, defaultRoles: defaults.map((role) => role.name).sort() };
    },

    script: (args) =>
      new Promise((resolve) => {
        execFile(
          'python3',
          [SCRIPT, '--url', base, ...args],
          { env: { ...process.env, KEYCLOAK_ADMIN_PASSWORD: adminPassword } },
          (error, stdout, stderr) => {
            resolve({ status: exitStatus(error), output: stdout + stderr });
          },
        );
      }),

    async stop() {
      await container.stop();
    },
  };
}
