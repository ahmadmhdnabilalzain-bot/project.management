import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

interface Realm {
  readonly revokeRefreshToken?: boolean;
  readonly refreshTokenMaxReuse?: number;
  readonly attributes?: Record<string, string>;
  readonly clients: { clientId: string; attributes?: Record<string, string> }[];
}

/** What sign-in relies on in the files that configure the identity provider and the web edge. */
describe.each([
  'infra/docker/keycloak/import/pm-dev-realm.json',
  'infra/docker/keycloak/demo/pm-demo-realm.json',
])('realm file %s', (file) => {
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
