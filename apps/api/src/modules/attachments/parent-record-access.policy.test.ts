import { describe, expect, it, vi } from 'vitest';
import {
  callerA1,
  callerFor,
  ORG_2,
  PROJECT_1,
  PROJECT_2,
  principalFor,
  RECORD_ID,
  ORG_1,
  RECORD_TYPE,
  rfiRegistry,
  TENANT_A,
  TENANT_B,
} from '../../../test/support/attachments-fixtures.js';
import {
  AttachableRecordRegistry,
  type AttachableRecordType,
} from './attachable-record-registry.js';
import type { AttachmentRecord } from './attachment.model.js';
import { ParentRecordAccessPolicy } from './parent-record-access.policy.js';

const REFERENCE = { recordType: RECORD_TYPE, recordId: RECORD_ID };

const attachmentOnRfi = (overrides: Partial<AttachmentRecord> = {}): AttachmentRecord => ({
  id: '00000000-0000-4000-8000-000000000001',
  tenantId: TENANT_A,
  projectId: PROJECT_1,
  recordType: RECORD_TYPE,
  recordId: RECORD_ID,
  uploadedBy: callerA1.userId,
  originalFilename: 'plan.pdf',
  declaredContentType: 'application/pdf',
  sizeBytes: 1,
  status: 'clean',
  storageKey: 'k',
  createdAt: new Date(),
  updatedAt: new Date(),
  rowVersion: 1,
  scanAttempts: 0,
  scannedAt: null,
  ...overrides,
});

/** The real policy service decides; the registry supplies the parent record's attributes. */
describe('ParentRecordAccessPolicy', () => {
  const policy = new ParentRecordAccessPolicy(rfiRegistry());

  it('lets a site engineer of the owning organisation attach to and view the parent record', async () => {
    expect(await policy.canAttach(callerA1, REFERENCE)).toBe(true);
    expect(await policy.canView(callerA1, attachmentOnRfi())).toBe(true);
  });

  it('needs the parent write action too: a read-only auditor may view but not attach', async () => {
    const auditor = callerFor(principalFor('read_only_auditor', { hostTenant: true }));

    expect(await policy.canView(auditor, attachmentOnRfi())).toBe(true);
    expect(await policy.canAttach(auditor, REFERENCE)).toBe(false);
  });

  it('hides the parent from another organisation whose role is bound to its own records (A2)', async () => {
    const otherOrg = callerFor(principalFor('site_engineer', { orgId: ORG_2 }));

    expect(await policy.canView(otherOrg, attachmentOnRfi())).toBe(false);
    expect(await policy.canAttach(otherOrg, REFERENCE)).toBe(false);
  });

  it('answers no for a record type nobody registered', async () => {
    expect(await policy.canAttach(callerA1, { ...REFERENCE, recordType: 'snag' })).toBe(false);
    expect(await policy.canView(callerA1, attachmentOnRfi({ recordType: 'snag' }))).toBe(false);
  });

  it('answers no for a parent record that does not exist', async () => {
    const missing = '12345678-1234-4234-8234-123456789012';

    expect(await policy.canAttach(callerA1, { ...REFERENCE, recordId: missing })).toBe(false);
    expect(await policy.canView(callerA1, attachmentOnRfi({ recordId: missing }))).toBe(false);
  });

  it.each([
    ['another tenant', callerFor(principalFor('site_engineer', { tenantId: TENANT_B }))],
    [
      'another project',
      callerFor(principalFor('site_engineer', { projectId: PROJECT_2 }), PROJECT_2),
    ],
  ])('answers no for a caller from %s', async (_label, caller) => {
    expect(await policy.canAttach(caller, REFERENCE)).toBe(false);
    expect(await policy.canView(caller, attachmentOnRfi())).toBe(false);
  });

  it('refuses a parent the module resolved into a different tenant or project than the request', async () => {
    const registry = new AttachableRecordRegistry();
    registry.register({
      recordType: RECORD_TYPE,
      recordClass: 'WSH',
      parentViewPermission: 'rfi:view',
      parentWritePermission: 'rfi:edit',
      // A buggy or hostile resolver returns a record from somewhere else.
      resolve: () => ({
        tenantId: TENANT_B,
        projectId: PROJECT_1,
        ownerOrgId: callerA1.principal.orgId,
      }),
    });

    expect(await new ParentRecordAccessPolicy(registry).canView(callerA1, attachmentOnRfi())).toBe(
      false,
    );
  });

  it('is not fooled by a principal whose role is assigned on another project', async () => {
    const wrongProject = callerFor(
      principalFor('site_engineer', { projectId: PROJECT_2 }),
      PROJECT_1,
    );

    expect(await policy.canAttach(wrongProject, REFERENCE)).toBe(false);
  });

  it('asks for the parent view permission too: attachment:view alone is not enough', async () => {
    const registry = new AttachableRecordRegistry();
    registry.register({
      recordType: RECORD_TYPE,
      recordClass: 'WSH',
      // No role holds this on an unrelated parent: the auditor may view files, not sign stamps.
      parentViewPermission: 'stamp:apply',
      parentWritePermission: 'rfi:edit',
      resolve: () => ({
        tenantId: TENANT_A,
        projectId: PROJECT_1,
        id: RECORD_ID,
        ownerOrgId: ORG_1,
      }),
    });
    const auditor = callerFor(principalFor('read_only_auditor', { hostTenant: true }));
    const record = { recordType: RECORD_TYPE, recordId: RECORD_ID };

    await expect(new ParentRecordAccessPolicy(registry).canView(auditor, record)).resolves.toBe(
      false,
    );
  });

  // The permission check alone would allow these: only the recheck of the record refuses them.
  it.each([
    ['another tenant', { tenantId: TENANT_B, projectId: PROJECT_1 }],
    ['another project', { tenantId: TENANT_A, projectId: PROJECT_2 }],
  ])('refuses a record of %s that the registering module returns', async (_name, foreign) => {
    const registry = new AttachableRecordRegistry();
    registry.register({
      recordType: RECORD_TYPE,
      recordClass: 'WSH',
      parentViewPermission: 'rfi:view',
      parentWritePermission: 'rfi:edit',
      resolve: () => ({
        ...foreign,
        id: RECORD_ID,
        ownerOrgId: ORG_1,
        discipline: 'GEN',
        locationPath: '/site/b1',
      }),
    });
    const principal = principalFor('site_engineer', foreign);
    const caller = { ...callerFor(principal), tenantId: TENANT_A, projectId: PROJECT_1 };

    expect(await new ParentRecordAccessPolicy(registry).canAttach(caller, REFERENCE)).toBe(false);
    expect(await new ParentRecordAccessPolicy(registry).canView(caller, attachmentOnRfi())).toBe(
      false,
    );
  });
});

describe('which files of a list the module lets a caller read', () => {
  const files = [{ id: 'a' }, { id: 'b' }];
  const policyWith = (hooks: Pick<AttachableRecordType, 'mayReadFile' | 'readableFiles'>) => {
    const registry = new AttachableRecordRegistry();
    registry.register({
      recordType: RECORD_TYPE,
      recordClass: 'WSH',
      parentViewPermission: 'rfi:view',
      parentWritePermission: 'rfi:edit',
      resolve: () => undefined,
      ...hooks,
    });
    return new ParentRecordAccessPolicy(registry);
  };

  it('asks once for the whole list where the module answers lists', async () => {
    const readableFiles = vi.fn(() => Promise.resolve(new Set(['b'])));
    const mayReadFile = vi.fn(() => Promise.resolve(true));

    const readable = await policyWith({ readableFiles, mayReadFile }).readableFiles(
      callerA1,
      RECORD_TYPE,
      files,
    );

    expect(readable).toEqual([{ id: 'b' }]);
    expect(readableFiles).toHaveBeenCalledTimes(1);
    expect(mayReadFile).not.toHaveBeenCalled();
  });

  it('asks file by file where it does not', async () => {
    const mayReadFile = vi.fn((_scope, id: string) => Promise.resolve(id === 'a'));

    await expect(
      policyWith({ mayReadFile }).readableFiles(callerA1, RECORD_TYPE, files),
    ).resolves.toEqual([{ id: 'a' }]);
  });
});
