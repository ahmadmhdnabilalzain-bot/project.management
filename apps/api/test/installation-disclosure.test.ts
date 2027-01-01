/**
 * Which client, release and commit are installed is for signed-in administrators only (L-059):
 * an anonymous caller must not learn it from any body or header.
 */
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { healthDetailsResponseSchema } from '@pm/contracts';
import { type Principal, ROLE_GRANTS, companyRolesFor, type RoleId } from '@pm/policy';
import { afterEach, describe, expect, it } from 'vitest';
import { startApp } from './support/http-app.js';

/** Values that appear nowhere else, so finding one in a response proves a leak. */
const identity = {
  CLIENT_NAME: 'leakcanary-client',
  APP_VERSION: '9.8.7-canary',
  APP_COMMIT: 'feedfacecafe',
};

const TENANT = 'tenant-1';

const principal = (roleId: RoleId): Principal => ({
  userId: 'user-1',
  tenantId: TENANT,
  orgId: 'org-1',
  partyType: 'consultant',
  hostTenant: true,
  assignments: [{ roleId, scope: { level: 'tenant' } }],
});

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The company seat of the caller: the session source gives a company route its company roles. */
const companyOf = (caller: Principal) => ({
  userId: caller.userId,
  tenantId: caller.tenantId,
  orgId: caller.orgId,
  hostTenant: true,
  partyTypes: [{ id: 'lead_consultant', class: 'consultant' as const }],
  roles: companyRolesFor(
    true,
    caller.assignments.map((assignment) => assignment.roleId),
  ),
});

const start = async (caller?: Principal, databaseUp = true) => {
  app = await startApp({
    databaseUp,
    environment: identity,
    ...(caller === undefined ? {} : { principal: caller, company: companyOf(caller) }),
  });
  return app;
};

const assertDiscloses = (response: { body: string; headers: object }, label: string) => {
  const seen = `${response.body}\n${JSON.stringify(response.headers)}`;
  for (const value of Object.values(identity)) {
    expect(seen, label).not.toContain(value);
  }
};

describe('GET /api/health/details', () => {
  it('answers an administrator with the service, client, version and commit', async () => {
    const api = await start(principal('tenant_admin'));

    const response = await api.inject({ method: 'GET', url: '/api/health/details' });

    expect(response.statusCode).toBe(200);
    expect(healthDetailsResponseSchema.parse(response.json())).toEqual({
      service: 'api',
      client: identity.CLIENT_NAME,
      version: identity.APP_VERSION,
      commit: identity.APP_COMMIT,
    });
  });

  it('answers 401 without a principal, and says nothing about the installation', async () => {
    const api = await start();

    const response = await api.inject({ method: 'GET', url: '/api/health/details' });

    expect(response.statusCode).toBe(401);
    assertDiscloses(response, 'anonymous details');
  });

  const otherRoles = (Object.keys(ROLE_GRANTS) as RoleId[]).filter(
    (roleId) => roleId !== 'tenant_admin',
  );

  it.each(otherRoles)('hides the details from a signed-in %s', async (roleId) => {
    const api = await start(principal(roleId));

    const response = await api.inject({ method: 'GET', url: '/api/health/details' });

    expect(response.statusCode).toBe(404);
    assertDiscloses(response, roleId);
  });
});

describe('anonymous responses', () => {
  it.each([true, false])('show no client, version or commit (database up: %s)', async (up) => {
    const api = await start(undefined, up);
    const requests = [
      { method: 'GET', url: '/api/health' },
      { method: 'GET', url: '/api/ready' },
      { method: 'GET', url: '/api/openapi.json' },
      { method: 'GET', url: '/api/docs/' },
      { method: 'GET', url: '/api/docs/swagger-ui-init.js' },
      { method: 'GET', url: '/api/health/details' },
      { method: 'GET', url: '/api/unknown' },
      {
        method: 'POST',
        url: '/api/health',
        headers: { 'content-type': 'application/json' },
        payload: '{not json',
      },
    ] as const;

    for (const request of requests) {
      assertDiscloses(await api.inject(request), `${request.method} ${request.url}`);
    }
  });
});
