import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

interface Realm {
  readonly revokeRefreshToken?: boolean;
  readonly refreshTokenMaxReuse?: number;
  readonly attributes?: Record<string, string>;
  readonly clients: ({ clientId: string; attributes?: Record<string, string> } & Record<
    string,
    unknown
  >)[];
  readonly requiredActions?: { alias: string; enabled: boolean }[];
  readonly users?: { username: string; clientRoles?: Record<string, string[]> }[];
  readonly clientScopeMappings?: Record<string, unknown>;
  readonly [setting: string]: unknown;
}

const DEV_REALM = 'infra/docker/keycloak/import/pm-dev-realm.json';
const STORY_REALM = 'infra/story/realm/pm-story-realm.json';
const CLIENT_REALM = 'infra/docker/keycloak/client/pm-realm.json';
const DEMO_REALM = 'infra/docker/keycloak/demo/pm-demo-realm.json';

/** What sign-in relies on in the files that configure the identity provider and the web edge. */
describe.each([DEV_REALM, CLIENT_REALM, DEMO_REALM])('realm file %s', (file) => {
  const realm = JSON.parse(root(file)) as Realm;

  it('rotates refresh tokens and detects a spent one (D-02)', () => {
    expect(realm.revokeRefreshToken).toBe(true);
    expect(realm.refreshTokenMaxReuse).toBe(0);
  });

  // Without the map the provider reports `acr` as "1", and no step-up could ever be met.
  it('names the authentication levels that step-up compares (ADR-0011 D5)', () => {
    expect(JSON.parse(realm.attributes?.['acr.loa.map'] ?? '{}')).toEqual({
      'pm-password': 1,
      'pm-mfa': 2,
    });
  });

  it('posts back-channel logout for the session to the API (ADR-0011 D6)', () => {
    const { attributes } = realm.clients.find((c) => c.clientId === 'pm-web') ?? {};
    expect(attributes?.['backchannel.logout.url']).toMatch(/(\/api\/auth\/backchannel-logout|\})$/);
    expect(attributes?.['backchannel.logout.session.required']).toBe('true');
  });
});

const parsed = (file: string) => JSON.parse(root(file)) as Realm;

/** What decides how strong a sign-in is (P-MFA). */
const SECOND_FACTOR_SETTINGS = [
  'authenticationFlows',
  'authenticatorConfig',
  'browserFlow',
  'requiredActions',
  'bruteForceProtected',
  'failureFactor',
  'resetPasswordAllowed',
  'otpPolicyType',
  'otpPolicyAlgorithm',
  'otpPolicyDigits',
  'otpPolicyPeriod',
  'otpPolicyLookAheadWindow',
  'otpPolicyCodeReusable',
  'supportedLocales',
  'loginTheme',
  'clientScopeMappings',
  // Who may change a person's address, which notices about their sign-in go to.
  'components',
] as const;

/** What a realm allows the client that resets factors, apart from its key. */
const resetClient = (realm: Realm) => {
  const client = realm.clients.find((c) => c.clientId === 'pm-identity-admin');
  const roles = realm.users?.find((u) => u.username === 'service-account-pm-identity-admin');
  return { ...client, secret: undefined, clientRoles: roles?.clientRoles };
};

describe.each([STORY_REALM, CLIENT_REALM])('the second factor in %s', (file) => {
  const [dev, other] = [parsed(DEV_REALM), parsed(file)];

  it.each(SECOND_FACTOR_SETTINGS)('is set up as in the dev realm: %s', (setting) => {
    expect(dev[setting]).toBeDefined();
    expect(other[setting]).toEqual(dev[setting]);
  });

  it('has the same reset client, which may manage users and nothing else', () => {
    expect(resetClient(other)).toEqual(resetClient(dev));
    expect(resetClient(other)).toMatchObject({
      fullScopeAllowed: false,
      standardFlowEnabled: false,
      directAccessGrantsEnabled: false,
      clientRoles: { 'realm-management': ['manage-users'] },
    });
  });
});

describe('the demo realm', () => {
  // Demo people are shared: none may lock the others out by setting up a factor (L-080).
  it('sets up no factor and has no reset client', () => {
    const demo = parsed(DEMO_REALM);
    const enabled = (demo.requiredActions ?? []).filter(({ enabled }) => enabled);

    expect(enabled.map(({ alias }) => alias)).not.toContain('CONFIGURE_TOTP');
    expect(enabled.map(({ alias }) => alias)).not.toContain('CONFIGURE_RECOVERY_AUTHN_CODES');
    expect(demo.clients.map(({ clientId }) => clientId)).not.toContain('pm-identity-admin');
  });
});

describe('demo blueprint', () => {
  it('gives the identity provider the address the demo realm posts logouts to', () => {
    expect(root('render.yaml')).toMatch(/key: DEMO_API_HOSTPORT\n\s+fromService:/);
  });
});

describe('web edge', () => {
  it('does not forward the back-channel logout route', () => {
    expect(root('infra/edge/Caddyfile')).toMatch(
      /\n(\t+)handle \/api\/auth\/backchannel-logout \{\n\1\trespond 404\n\1\}\n/,
    );
  });
});
