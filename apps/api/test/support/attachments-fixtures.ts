import { Outbox } from '../../src/platform/events/outbox.js';
import { CanonicalCopyOnClean } from '../../src/modules/attachments/attachment.canonical-copy.js';
import { createHash } from 'node:crypto';
import { type Principal, ROLE_GRANTS, type RoleAssignment, type RoleId } from '@pm/policy';
import { authTestEnvironment } from '../../src/config/auth-test-environment.js';
import { vi } from 'vitest';
import { type AppConfig, loadConfig } from '../../src/config/index.js';
import {
  AttachableRecordRegistry,
  type RecordScope,
} from '../../src/modules/attachments/attachable-record-registry.js';
import type {
  AttachmentCaller,
  AttachmentRecord,
  RecordReference,
} from '../../src/modules/attachments/attachment.model.js';
import {
  AttachmentAccessPolicy,
  AttachmentRuntime,
} from '../../src/modules/attachments/attachment.ports.js';
import {
  AttachmentRepository,
  type AttachmentScope,
  type AttachmentTransition,
  type CompletionClaim,
  type CompletionRelease,
  type NewAttachment,
  type RecordPage,
  type ListedAttachment,
  type RowAddress,
} from '../../src/modules/attachments/attachment.repository.js';
import {
  ScanFailedError,
  type ScanInput,
  type ScanVerdict,
  VirusScanner,
} from '../../src/modules/attachments/scan/virus-scanner.js';
import { TEST_INSTALLATION } from './installation-identity.js';
import { throwawayEscrowKeyFile } from './escrow-key.js';

const escrowKeyFile = throwawayEscrowKeyFile();

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_1 = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
export const PROJECT_2 = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
export const USER_1 = '11111111-1111-4111-8111-111111111111';
export const USER_2 = '22222222-2222-4222-8222-222222222222';
export const ORG_1 = '0a0a0a0a-0a0a-40a0-80a0-0a0a0a0a0a0a';
export const ORG_2 = '0b0b0b0b-0b0b-40b0-80b0-0b0b0b0b0b0b';
export const RECORD_ID = '99999999-9999-4999-8999-999999999999';
export const RECORD_TYPE = 'site_query';

/** The hash of an upload simulated by size alone: that many zero bytes. */
export const zeroesSha256 = (sizeBytes: number): string =>
  createHash('sha256').update(new Uint8Array(sizeBytes)).digest('hex');
/** The hash of the 2048-byte upload most tests declare. */
export const UPLOADED_SHA256 = zeroesSha256(2048);

/**
 * A principal holding `roleId` on `projectId`. Roles that carry the discipline or location
 * conditions (A3, A4) get matching lists so the conditions are satisfied by the default record.
 */
export function principalFor(
  roleId: RoleId,
  options: {
    tenantId?: string;
    projectId?: string;
    userId?: string;
    orgId?: string;
    /** Roles whose party is the host tenant (the read-only auditor) need this flag. */
    hostTenant?: boolean;
  } = {},
): Principal {
  // Test hooks cast header text to a role: a typo must not become a 500 that passes as a refusal.
  if (!Object.hasOwn(ROLE_GRANTS, roleId)) {
    throw new Error(`principalFor: unknown role "${roleId}"`);
  }
  const abac: readonly string[] = ROLE_GRANTS[roleId].abac;
  const assignment: RoleAssignment = {
    roleId,
    scope: { level: 'project', projectId: options.projectId ?? PROJECT_1 },
    ...(abac.includes('A3') ? { disciplines: ['GEN'] } : {}),
    ...(abac.includes('A4') ? { locationPrefixes: ['/site/b1'] } : {}),
  };
  return {
    userId: options.userId ?? USER_1,
    tenantId: options.tenantId ?? TENANT_A,
    orgId: options.orgId ?? ORG_1,
    partyType: 'contractor',
    partyTypeId: 'main_contractor',
    ...(options.hostTenant === true ? { hostTenant: true } : {}),
    assignments: [assignment],
  };
}

export function callerFor(principal: Principal, projectId: string = PROJECT_1): AttachmentCaller {
  return { tenantId: principal.tenantId, projectId, userId: principal.userId, principal };
}

/** A site engineer of organisation 1 on project 1: may edit RFIs and attach files to them. */
export const callerA1: AttachmentCaller = callerFor(principalFor('site_engineer'));

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    ...TEST_INSTALLATION,
    // Dummy values: any non-local profile requires storage. Services under test get an injected fake.
    S3_REGION: 'auto',
    S3_BUCKET: 'pm-files',
    S3_ACCESS_KEY_ID: 'test-key-id',
    S3_SECRET_ACCESS_KEY: 'test-secret-value',
    // Sign-in is mandatory outside the local profile (ADR-0011); the module itself is never started here.
    ...(overrides['DEPLOYMENT_PROFILE'] !== undefined && overrides['DEPLOYMENT_PROFILE'] !== 'local'
      ? // These tests may boot the whole application, which reads the escrow key file.
        { ...authTestEnvironment, CRYPTO_ESCROW_KEY_FILE: escrowKeyFile }
      : {}),
    S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    // Some tests boot the whole app and there is no key store: only production requires one.
    ...(overrides['DEPLOYMENT_PROFILE'] === 'demo'
      ? { CRYPTO_KEY_PROVIDER: '', CRYPTO_ESCROW_KEY_FILE: '' }
      : {}),
    ...overrides,
  });
}

const key = (scope: AttachmentScope): string => `${scope.tenantId}|${scope.projectId}`;

/** Repository double that mimics row-level security: a caller sees only its tenant AND project. */
export class InMemoryAttachmentRepository extends AttachmentRepository {
  readonly rows = new Map<string, AttachmentRecord>();

  insert(attachment: NewAttachment, now: Date, _tx?: unknown): Promise<AttachmentRecord> {
    const record: AttachmentRecord = {
      ...attachment,
      updatedAt: now,
      rowVersion: 1,
      scanAttempts: 0,
      scannedAt: null,
      completionLeaseUntil: null,
    };
    this.rows.set(record.id, record);
    return Promise.resolve(record);
  }

  findById(scope: AttachmentScope, id: string): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(id);
    return Promise.resolve(row !== undefined && key(row) === key(scope) ? row : undefined);
  }

  /** The tenants this "database" knows. */
  readonly tenantIds = new Set<string>([TENANT_A, TENANT_B]);

  tenantExists(tenantId: string): Promise<boolean> {
    return Promise.resolve(this.tenantIds.has(tenantId));
  }

  holdsAnyTenant(): Promise<boolean> {
    return Promise.resolve(this.tenantIds.size > 0);
  }

  findByStorageKey(
    scope: AttachmentScope,
    storageKey: string,
  ): Promise<AttachmentRecord | undefined> {
    return Promise.resolve(
      [...this.rows.values()].find(
        (row) => row.storageKey === storageKey && key(row) === key(scope),
      ),
    );
  }

  markObjectRemoved(file: { readonly id: string }, now: Date): Promise<void> {
    const found = this.rows.get(file.id);
    if (found !== undefined) this.rows.set(file.id, { ...found, objectRemovedAt: now });
    return Promise.resolve();
  }

  claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(claim.id);
    if (
      row === undefined ||
      key(row) !== key(claim) ||
      (row.status !== 'pending_upload' && row.status !== 'quarantined') ||
      row.rowVersion !== claim.expectedRowVersion ||
      (row.completionLeaseUntil != null && row.completionLeaseUntil > claim.now)
    ) {
      return Promise.resolve(undefined);
    }
    const claimed: AttachmentRecord = {
      ...row,
      completionLeaseUntil: claim.leaseUntil,
      updatedAt: claim.now,
      rowVersion: row.rowVersion + 1,
    };
    this.rows.set(row.id, claimed);
    return Promise.resolve(claimed);
  }

  releaseCompletion(release: CompletionRelease): Promise<void> {
    const row = this.rows.get(release.id);
    if (
      row !== undefined &&
      key(row) === key(release) &&
      row.completionLeaseUntil?.getTime() === release.leaseUntil.getTime()
    ) {
      this.rows.set(row.id, { ...row, completionLeaseUntil: null });
    }
    return Promise.resolve();
  }

  listByRecord(
    address: RowAddress,
    { recordType, recordId }: { recordType: string; recordId: string },
    { limit, after }: RecordPage,
  ): Promise<ListedAttachment[]> {
    const from = after && new Date(after.at);
    const files = [...this.rows.values()]
      .filter(
        (row) =>
          row.tenantId === address.tenantId &&
          row.projectId === address.projectId &&
          row.recordType === recordType &&
          row.recordId === recordId &&
          row.status !== 'rejected' &&
          row.status !== 'deleted' &&
          (from === undefined ||
            row.createdAt < from ||
            (row.createdAt.getTime() === from.getTime() && row.id > (after?.id ?? ''))),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
    return Promise.resolve(
      files
        .slice(0, limit + 1)
        .map((file) => ({ ...file, cursorAt: file.createdAt.toISOString().replace('Z', '000Z') })),
    );
  }

  transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(change.id);
    if (
      row === undefined ||
      key(row) !== key(change) ||
      row.status !== change.from ||
      row.rowVersion !== change.expectedRowVersion
    ) {
      return Promise.resolve(undefined);
    }
    const updated: AttachmentRecord = {
      ...row,
      status: change.to,
      completionLeaseUntil: null,
      storageKey: change.storageKey ?? row.storageKey,
      scannedAt: change.scannedAt ?? row.scannedAt,
      scanAttempts: row.scanAttempts + (change.countScanAttempt === true ? 1 : 0),
      updatedAt: change.now,
      rowVersion: row.rowVersion + 1,
    };
    this.rows.set(row.id, updated);
    return Promise.resolve(updated);
  }
}

export class FixedRuntime extends AttachmentRuntime {
  private counter = 0;

  now(): Date {
    return new Date('2026-12-07T10:00:00.000Z');
  }

  newId(): string {
    this.counter += 1;
    return `00000000-0000-4000-8000-${String(this.counter).padStart(12, '0')}`;
  }
}

/** A policy the test controls; defaults to allowing everything. */
export const ALL_MODULES_ON = { isRecordTypeEnabled: (): boolean => true };

export class StubPolicy extends AttachmentAccessPolicy {
  allowsGeneralDownload(): boolean {
    return true;
  }

  isGrantProtected(): boolean {
    return false;
  }

  assertAdmits(): Promise<void> {
    return Promise.resolve();
  }

  mayReadFile(): Promise<boolean> {
    return Promise.resolve(true);
  }

  readableFiles<F extends { readonly id: string }>(
    _caller: unknown,
    _recordType: string,
    files: readonly F[],
  ): Promise<F[]> {
    return Promise.resolve([...files]);
  }

  listsReadableOnly(): boolean {
    return false;
  }

  canAttachResult = true;
  takesFilesResult = true;
  takesFiles(): Promise<boolean> {
    return Promise.resolve(this.takesFilesResult);
  }
  canViewResult = true;
  readonly canView = vi.fn((): Promise<boolean> => Promise.resolve(this.canViewResult));
  readonly canAttach = vi.fn(
    (_caller: AttachmentCaller, _record: RecordReference): Promise<boolean> =>
      Promise.resolve(this.canAttachResult),
  );
}

/** A scanner whose verdict the test scripts: clean, infected, or failing. */
export class ScriptedScanner extends VirusScanner {
  readonly engine = 'scripted';
  next: 'clean' | 'infected' | 'encrypted' | 'fail' | 'outage' = 'clean';
  readonly calls: ScanInput[] = [];

  scan(input: ScanInput): Promise<ScanVerdict> {
    this.calls.push(input);
    if (this.next === 'outage') {
      return Promise.reject(new ScanFailedError('no_scanner_configured'));
    }
    if (this.next === 'fail') {
      return Promise.reject(new ScanFailedError('scripted_failure'));
    }
    if (this.next === 'encrypted') {
      return Promise.resolve({ outcome: 'encrypted' });
    }
    return Promise.resolve(
      this.next === 'clean'
        ? { outcome: 'clean' }
        : { outcome: 'infected', signature: 'Scripted-Test-Signature' },
    );
  }
}

/**
 * A registry with a stand-in record type, `site_query`,. The record `RECORD_ID` exists in project 1 of tenant A,
 * owned by organisation 1, in discipline GEN and location /site/b1; anything else does not exist.
 */
export function rfiRegistry(): AttachableRecordRegistry {
  const registry = new AttachableRecordRegistry();
  registry.register({
    recordType: RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'rfi:view',
    parentWritePermission: 'rfi:edit',
    resolve: (scope: RecordScope, recordId: string) =>
      recordId === RECORD_ID && scope.tenantId === TENANT_A && scope.projectId === PROJECT_1
        ? {
            tenantId: TENANT_A,
            projectId: PROJECT_1,
            id: RECORD_ID,
            ownerOrgId: ORG_1,
            discipline: 'GEN',
            locationPath: '/site/b1',
          }
        : undefined,
  });
  return registry;
}

/** For tests whose record types ask for no canonical copy. */
export const NO_CANONICAL_COPIES = new CanonicalCopyOnClean(
  new AttachableRecordRegistry(),
  new Outbox(),
);
