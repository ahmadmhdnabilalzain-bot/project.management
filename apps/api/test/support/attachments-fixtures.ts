import { createHash } from 'node:crypto';
import { authTestEnvironment } from '../../src/config/auth-test-environment.js';
import { vi } from 'vitest';
import { type AppConfig, loadConfig } from '../../src/config/index.js';
import type {
  AttachmentCaller,
  AttachmentRecord,
} from '../../src/modules/attachments/attachment.model.js';
import {
  AttachmentAccessPolicy,
  AttachmentRuntime,
} from '../../src/modules/attachments/attachment.ports.js';
import {
  AttachmentRepository,
  type AttachmentTransition,
  type CompletionClaim,
  type CompletionRelease,
  type NewAttachment,
} from '../../src/modules/attachments/attachment.repository.js';
import { TEST_INSTALLATION } from './installation-identity.js';

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const USER_1 = '11111111-1111-4111-8111-111111111111';
export const USER_2 = '22222222-2222-4222-8222-222222222222';
export const RECORD_ID = '99999999-9999-4999-8999-999999999999';

/** The SHA-256 of `sizeBytes` zero bytes: what `simulateUpload(key, sizeBytes, ...)` stores. */
export const zeroesSha256 = (sizeBytes: number): string =>
  createHash('sha256').update(new Uint8Array(sizeBytes)).digest('hex');
/** The hash of the 2048-byte upload most tests declare. */
export const UPLOADED_SHA256 = zeroesSha256(2048);

export const callerA1: AttachmentCaller = { tenantId: TENANT_A, userId: USER_1 };

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm',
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
      ? authTestEnvironment
      : {}),
    S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    // Some tests boot the whole app and there is no key store: only production requires one.
    ...(overrides['DEPLOYMENT_PROFILE'] === 'demo' ? { CRYPTO_KEY_PROVIDER: '' } : {}),
    ...overrides,
  });
}

/** Repository double that mimics row-level security: a tenant never sees another tenant's rows. */
export class InMemoryAttachmentRepository extends AttachmentRepository {
  readonly rows = new Map<string, AttachmentRecord>();

  insert(attachment: NewAttachment, now: Date): Promise<AttachmentRecord> {
    const record: AttachmentRecord = { ...attachment, updatedAt: now, rowVersion: 1 };
    this.rows.set(record.id, record);
    return Promise.resolve(record);
  }

  findById(tenantId: string, id: string): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(id);
    return Promise.resolve(row?.tenantId === tenantId ? row : undefined);
  }

  /** The tenants this "database" knows. */
  readonly tenantIds = new Set<string>([TENANT_A, TENANT_B]);

  tenantExists(tenantId: string): Promise<boolean> {
    return Promise.resolve(this.tenantIds.has(tenantId));
  }

  holdsAnyTenant(): Promise<boolean> {
    return Promise.resolve(this.tenantIds.size > 0);
  }

  findByStorageKey(tenantId: string, storageKey: string): Promise<AttachmentRecord | undefined> {
    return Promise.resolve(
      [...this.rows.values()].find(
        (row) => row.tenantId === tenantId && row.storageKey === storageKey,
      ),
    );
  }

  transition(change: AttachmentTransition): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(change.id);
    if (
      row?.tenantId !== change.tenantId ||
      row.status !== change.from ||
      row.rowVersion !== change.expectedRowVersion
    ) {
      return Promise.resolve(undefined);
    }
    const updated: AttachmentRecord = {
      ...row,
      status: change.to,
      storageKey: change.storageKey ?? row.storageKey,
      completionLeaseUntil: null,
      updatedAt: change.now,
      rowVersion: row.rowVersion + 1,
    };
    this.rows.set(row.id, updated);
    return Promise.resolve(updated);
  }

  claimCompletion(claim: CompletionClaim): Promise<AttachmentRecord | undefined> {
    const row = this.rows.get(claim.id);
    if (
      row?.tenantId !== claim.tenantId ||
      row.status !== 'pending_upload' ||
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
      row?.tenantId === release.tenantId &&
      row.completionLeaseUntil?.getTime() === release.leaseUntil.getTime()
    ) {
      this.rows.set(row.id, { ...row, completionLeaseUntil: null });
    }
    return Promise.resolve();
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
export class StubPolicy extends AttachmentAccessPolicy {
  canAttachResult = true;
  canViewResult = true;
  readonly canView = vi.fn((): Promise<boolean> => Promise.resolve(this.canViewResult));
  readonly canAttach = vi.fn((): Promise<boolean> => Promise.resolve(this.canAttachResult));
}
