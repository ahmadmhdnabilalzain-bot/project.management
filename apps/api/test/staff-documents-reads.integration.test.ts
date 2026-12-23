import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  admin,
  call,
  count,
  GUEST_ORG,
  postgres,
  resetSession,
  session,
  startHarness,
  stopHarness,
  TENANT,
  USER,
} from './support/staff-documents-routes-harness.js';

// Who reads the reference lists, the cursors and the `Link` header, and a settings read that
// writes nothing.

beforeAll(startHarness);
afterAll(stopHarness);
beforeEach(resetSession);

const cursorOf = (key: readonly unknown[]) =>
  Buffer.from(JSON.stringify(key)).toString('base64url');

const guest = (assignments: Principal['assignments']): Principal => ({
  userId: USER,
  tenantId: TENANT,
  orgId: GUEST_ORG,
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments,
});
const onOneProject = (roleId: 'project_manager' | 'hse_manager' | 'hr_officer') =>
  guest([{ roleId, scope: { level: 'project', projectId: GUEST_ORG } }]);

describe('who reads the reference lists', () => {
  it('lets a member with no role read the document types and nothing else', async () => {
    session.principal = guest([]);

    expect((await call('GET', '/document-types')).status).toBe(200);
    expect((await call('GET', '/requirements')).status).toBe(403);
    expect((await call('GET', '/staff-roles')).status).toBe(403);
    // Not a reference list but a record of the company: a refused read is a 404.
    expect((await call('GET', '/settings')).status).toBe(404);
  });

  it.each(['project_manager', 'hse_manager', 'hr_officer'] as const)(
    'lets a %s of one project read the matrix and the staff roles',
    async (roleId) => {
      session.principal = onOneProject(roleId);

      expect((await call('GET', '/requirements')).status).toBe(200);
      expect((await call('GET', '/staff-roles')).status).toBe(200);
    },
  );

  it('refuses a person with no membership', async () => {
    session.principal = { ...guest([]), userId: TENANT };

    expect((await call('GET', '/document-types')).status).toBe(403);
  });

  it('gives a member no write', async () => {
    session.principal = onOneProject('hr_officer');

    // They read the matrix, so the refusal says so (AC-SD-32).
    expect((await call('POST', '/requirements', { body: {} })).status).toBe(403);
  });
});

describe('cursors', () => {
  it.each([
    ['/document-types', cursorOf(['P-\u0000'])],
    ['/staff-roles', cursorOf([1, 'a\u0000'])],
    ['/staff-roles', cursorOf([2_147_483_648, 'hse_manager'])],
    ['/staff-roles', cursorOf([-1, 'hse_manager'])],
    ['/requirements', cursorOf(['not-a-uuid'])],
  ])('answers 400 CURSOR_INVALID to a forged one on %s', async (path, cursor) => {
    const reply = await call('GET', `${path}?cursor=${cursor}`);

    expect(reply.status).toBe(400);
    expect(JSON.stringify(reply.body)).toContain('CURSOR_INVALID');
  });
});

describe('the Link header', () => {
  it.each(['/document-types', '/staff-roles', '/requirements'])(
    'gives the next page of %s, and none on the last',
    async (path) => {
      const first = await call('GET', `${path}?limit=1`);
      const next = /^<\/api\/v1\/compliance(.+)>; rel="next"$/.exec(first.link ?? '')?.[1];
      const second = await call('GET', next ?? 'missing');

      expect(next).toContain(`cursor=${first.body.page.nextCursor ?? 'none'}`);
      expect(second.status).toBe(200);
      expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
      const all = await call('GET', `${path}?limit=100`);
      expect(all.link === undefined).toBe(all.body.page.nextCursor === null);
    },
  );

  it('keeps the filters of the list', async () => {
    const reply = await call('GET', '/document-types?limit=1&subjectKind=company&active=true');

    expect(reply.link).toContain('subjectKind=company');
    expect(reply.link).toContain('active=true');
    expect(reply.link).toContain('limit=1');
  });
});

describe('a tenant that has no settings row', () => {
  it('answers the defaults without writing, and the first write accepts that ETag', async () => {
    await postgres.adminPool.query(`delete from compliance_settings where tenant_id = $1`, [
      TENANT,
    ]);
    session.principal = admin();

    const read = await call('GET', '/settings');
    expect(read.body).toEqual({
      defaultAlertOffsetsDays: [90, 60, 30, 7],
      expiredRepeatDays: 7,
      statusStaleAfterHours: 36,
      rowVersion: 1,
    });
    expect(await count('compliance_settings', 'tenant_id = $1', [TENANT])).toBe(0);

    const written = await call('PUT', '/settings', {
      body: { defaultAlertOffsetsDays: [10], expiredRepeatDays: 2, statusStaleAfterHours: 4 },
      headers: { 'if-match': read.etag ?? '' },
    });
    expect(written.body).toMatchObject({ expiredRepeatDays: 2, rowVersion: 2 });
  });
});
