import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { seedStaffDocumentCatalogue } from '../src/modules/staff-documents/index.js';
import {
  GUEST_ORG,
  HOST_ORG,
  TENANT,
  admin,
  audits,
  call,
  count,
  craneRow,
  newType,
  organisationAdmin,
  patch,
  post,
  provisioning,
  remove,
  resetSession,
  roleVersion,
  session,
  settingsColumn,
  startHarness,
  stopHarness,
} from './support/staff-documents-routes-harness.js';

// The seed, the reference reads, who may write, the settings and the document types.

beforeAll(startHarness);
afterAll(stopHarness);
beforeEach(resetSession);

describe('the first fill of a tenant', () => {
  it('emits one EV-S7 per requirement row and stamps every scope', async () => {
    const rows = await count('document_requirement', `tenant_id = $1 and origin = 'system'`, [
      TENANT,
    ]);

    expect(
      await count(
        'outbox_event',
        `tenant_id = $1 and event_type = 'compliance.requirement_changed.v1' and actor_type = 'system'`,
        [TENANT],
      ),
    ).toBe(rows);
    expect(await settingsColumn('requirements_changed_at')).not.toBeNull();
    expect(await roleVersion('hse_manager')).not.toBeNull();
  });

  it('adds no event when it runs again', async () => {
    const before = await count('outbox_event', 'tenant_id = $1', [TENANT]);
    await provisioning.withTenant(TENANT, (tx) => seedStaffDocumentCatalogue(tx, TENANT));

    expect(await count('outbox_event', 'tenant_id = $1', [TENANT])).toBe(before);
  });
});

describe('reading the reference data', () => {
  it('pages every document type exactly once, in code order', async () => {
    const codes: string[] = [];
    let cursor = '';
    do {
      const page = await call('GET', `/document-types?limit=20${cursor}`);
      codes.push(...page.body.data.map((type: { code: string }) => type.code));
      cursor = page.body.page.nextCursor === null ? '' : `&cursor=${page.body.page.nextCursor}`;
    } while (cursor !== '');

    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.length).toBe(await count('document_type', 'tenant_id = $1', [TENANT]));
  });

  it('pages the roles and the matrix, and refuses a forged cursor', async () => {
    const roles = await call('GET', '/staff-roles?limit=100');
    const first = await call('GET', '/requirements?limit=1');
    const second = await call('GET', `/requirements?limit=1&cursor=${first.body.page.nextCursor}`);

    expect(roles.body.data.length).toBeGreaterThan(20);
    expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
    expect((await call('GET', '/requirements?cursor=bm90LWEta2V5')).status).toBe(400);
    expect((await call('GET', '/requirements?limit=101')).status).toBe(400);
  });

  it('filters types by subject', async () => {
    const page = await call('GET', '/document-types?subjectKind=company&limit=100');

    expect(page.body.data.length).toBeGreaterThan(0);
    expect(
      page.body.data.every((type: { subjectKind: string }) => type.subjectKind === 'company'),
    ).toBe(true);
  });
});

describe('who may write', () => {
  it.each([
    ['a guest company', GUEST_ORG, false],
    ['the host company', HOST_ORG, true],
  ])('lets the organisation admin of %s read and never write', async (_name, orgId, host) => {
    const current = await call('GET', '/settings');
    session.principal = organisationAdmin(orgId, host);
    const settings = {
      defaultAlertOffsetsDays: [1],
      expiredRepeatDays: 1,
      statusStaleAfterHours: 1,
    };

    expect((await call('GET', '/requirements')).status).toBe(200);
    expect((await call('GET', '/settings')).status).toBe(200);
    const put = await call('PUT', '/settings', {
      body: settings,
      headers: { 'if-match': current.etag ?? '' },
    });
    // Hidden: the tenant settings are not their organisation's.
    expect(put.status).toBe(404);
    expect((await post('/requirements', {})).status).toBe(403);
    // They may not see document types at all, so the refusal does not confirm anything (404).
    expect((await post('/document-types', newType('X-NO'))).status).toBe(404);
    expect((await call('GET', '/document-types')).status).toBe(404);
    session.principal = admin();
    expect((await call('GET', '/settings')).body).toEqual(current.body);
  });
});

describe('tenant settings', () => {
  it('replaces them under If-Match and audits the change', async () => {
    const current = await call('GET', '/settings');
    const body = {
      defaultAlertOffsetsDays: [60, 14],
      expiredRepeatDays: 3,
      statusStaleAfterHours: 24,
    };

    expect((await call('PUT', '/settings', { body })).status).toBe(428);
    const replaced = await call('PUT', '/settings', {
      body,
      headers: { 'if-match': current.etag ?? '' },
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body).toEqual({ ...body, rowVersion: current.body.rowVersion + 1 });
    const stale = await call('PUT', '/settings', {
      body,
      headers: { 'if-match': current.etag ?? '' },
    });
    expect(stale.body.code).toBe('STALE_VERSION');
    expect(await count('audit_event', `action = 'compliance.settings_changed'`)).toBe(1);
  });

  it('keeps an administrator ETag valid across a matrix write', async () => {
    const before = await call('GET', '/settings');
    const baselineVersion = await settingsColumn('requirements_changed_at');
    const type = await post('/document-types', newType('T-BASE'));
    await post('/requirements', {
      staffRoleId: null,
      documentTypeId: type.body.id,
      severity: 'advisory',
      emirateProfile: 'any',
      appliesToRegime: 'any',
    });

    expect((await settingsColumn('requirements_changed_at'))?.getTime()).toBeGreaterThan(
      baselineVersion?.getTime() ?? 0,
    );
    expect((await call('GET', '/settings')).etag).toBe(before.etag);
  });
});

describe('document types', () => {
  it('creates once per idempotency key and refuses a second code', async () => {
    const key = randomUUID();
    const first = await post('/document-types', newType('T-ONCE'), key);
    const replay = await post('/document-types', newType('T-ONCE'), key);

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ origin: 'tenant', expirySource: 'own', rowVersion: 1 });
    expect(replay.body.id).toBe(first.body.id);
    expect((await post('/document-types', newType('T-ONCE'))).body.code).toBe(
      'DOCUMENT_TYPE_CODE_DUPLICATE',
    );
    expect((await call('POST', '/document-types', { body: newType('T-KEYLESS') })).status).toBe(
      400,
    );
    expect(await audits(first.body.id)).toEqual(['compliance.document_type_created']);
  });

  it('refuses a medical type that is not S3', async () => {
    const reply = await post('/document-types', newType('T-MED', { domain: 'medical' }));

    expect(reply.status).toBe(400);
  });

  it('changes a name under If-Match and keeps locked fields locked', async () => {
    const { body } = await post('/document-types', newType('T-NAME'));
    const path = `/document-types/${body.id}`;

    expect((await call('PATCH', path, { body: { nameEn: 'x' } })).status).toBe(428);
    const renamed = await patch(path, 1, { nameEn: 'Renamed' });
    expect(renamed.body).toMatchObject({ nameEn: 'Renamed', rowVersion: 2 });
    expect((await patch(path, 1, { nameEn: 'Late' })).body.code).toBe('STALE_VERSION');
    expect((await patch(path, 2, { sensitivity: 'S0' })).body.code).toBe('DOCUMENT_TYPE_LOCKED');
  });

  it('does not deactivate a type that an active requirement uses', async () => {
    const { type, row } = await craneRow();
    const path = `/document-types/${type.id}`;

    expect((await patch(path, 1, { active: false })).body.code).toBe('DOCUMENT_TYPE_LOCKED');
    await remove(`/requirements/${row.id}`, row.rowVersion);
    expect((await patch(path, 1, { active: false })).status).toBe(200);
    const again = await patch(`/requirements/${row.id}`, row.rowVersion + 1, {
      active: true,
    });
    expect(again.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
  });
});
