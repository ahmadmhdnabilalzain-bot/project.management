/**
 * Anchors in a bucket with object lock (ADR-0019 D4): one object per tenant and day, locked in
 * compliance mode, written by an identity that can write and read and delete nothing
 * (`infra/storage/anchor-policy.json`).
 */
import {
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  ListObjectVersionsCommand,
  type ObjectVersion,
  PutObjectCommand,
  type S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { z } from 'zod';
import type { ObjectStorageConfig } from '../../config/index.js';
import { ObjectStorageError } from '../storage/object-storage.js';
import { s3Client } from '../storage/s3-object-storage.js';
import {
  AuditAnchorBucketNotLockedError,
  type AuditAnchor,
  type AuditAnchorStore,
} from './audit-anchor-store.js';

/** The longest retention floor of the product, 13 years from handover (ADR-0019 D4). */
export const ANCHOR_RETENTION_YEARS = 13;

const SOCKET_IDLE_TIMEOUT_MS = 30_000;
const MAX_ANCHOR_BYTES = 1_024;

const storedAnchor = z.strictObject({
  tenantId: z.uuid(),
  seq: z.int().positive(),
  headHash: z.string().regex(/^[0-9a-f]{64}$/),
  anchoredAt: z.iso.datetime().transform((value) => new Date(value)),
});

const prefixOf = (tenantId: string): string => `audit-anchors/${tenantId.toLowerCase()}/`;

export const anchorKey = (anchor: Pick<AuditAnchor, 'tenantId' | 'anchoredAt'>): string =>
  `${prefixOf(anchor.tenantId)}${anchor.anchoredAt.toISOString().slice(0, 10)}.json`;

/** The provider's refusal to write over a key that has an object (`If-None-Match: *`). */
const isTaken = (error: unknown): boolean =>
  error instanceof S3ServiceException && [409, 412].includes(error.$metadata.httpStatusCode ?? 0);

interface Version {
  readonly key: string;
  readonly versionId: string;
  readonly written: number;
}

/** Within one key the listing runs from the newest version to the oldest. */
function earliestOfLatestKey(
  best: Version | undefined,
  listed: readonly ObjectVersion[],
): Version | undefined {
  let found = best;
  for (const { Key, VersionId, LastModified } of listed) {
    if (Key === undefined || VersionId === undefined || LastModified === undefined) {
      throw new Error('The provider omitted a field from a version listing.');
    }
    const version = { key: Key, versionId: VersionId, written: LastModified.getTime() };
    const earlier = version.key === found?.key && version.written <= found.written;
    if (found === undefined || version.key > found.key || earlier) {
      found = version;
    }
  }
  return found;
}

export class S3AuditAnchorStore implements AuditAnchorStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ObjectStorageConfig) {
    this.client = s3Client(config, config, SOCKET_IDLE_TIMEOUT_MS);
    this.bucket = config.bucket;
  }

  async put(anchor: AuditAnchor): Promise<'written' | 'already_anchored'> {
    const until = new Date(anchor.anchoredAt);
    until.setUTCFullYear(until.getUTCFullYear() + ANCHOR_RETENTION_YEARS);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: anchorKey(anchor),
          Body: JSON.stringify(anchor),
          ContentType: 'application/json',
          IfNoneMatch: '*',
          ObjectLockMode: 'COMPLIANCE',
          ObjectLockRetainUntilDate: until,
          // A locked write needs a checksum of its body.
          ChecksumAlgorithm: 'SHA256',
        }),
      );
      return 'written';
    } catch (error) {
      if (isTaken(error)) {
        return 'already_anchored';
      }
      throw new ObjectStorageError('anchorPut', { cause: error });
    }
  }

  async newest(tenantId: string): Promise<AuditAnchor | undefined> {
    const version = await this.newestVersion(prefixOf(tenantId));
    if (version === undefined) {
      return undefined;
    }
    try {
      const output = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: version.key,
          VersionId: version.versionId,
        }),
      );
      if (output.Body === undefined || (output.ContentLength ?? 0) > MAX_ANCHOR_BYTES) {
        throw new Error('The anchor object has no body of an anchor.');
      }
      const anchor = storedAnchor.parse(JSON.parse(await output.Body.transformToString()));
      if (anchor.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
        throw new Error('The anchor names another tenant than its key.');
      }
      return anchor;
    } catch (error) {
      throw new ObjectStorageError('anchorRead', { cause: error });
    }
  }

  async assertLocked(signal?: AbortSignal): Promise<void> {
    try {
      const output = await this.client.send(
        new GetObjectLockConfigurationCommand({ Bucket: this.bucket }),
        signal === undefined ? {} : { abortSignal: signal },
      );
      if (output.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled') {
        throw new AuditAnchorBucketNotLockedError();
      }
    } catch (error) {
      if (error instanceof AuditAnchorBucketNotLockedError) {
        throw error;
      }
      if (
        error instanceof S3ServiceException &&
        error.name === 'ObjectLockConfigurationNotFoundError'
      ) {
        throw new AuditAnchorBucketNotLockedError({ cause: error });
      }
      throw new ObjectStorageError('anchorLockCheck', { cause: error });
    }
  }

  close(): void {
    this.client.destroy();
  }

  /**
   * The first version of the latest day. Versions, not objects: a later write or a delete marker on
   * the same key hides an object, and neither removes the version that was locked.
   */
  private async newestVersion(prefix: string): Promise<Version | undefined> {
    let found: Version | undefined;
    let keyMarker: string | undefined;
    let versionMarker: string | undefined;
    try {
      do {
        const page = await this.client.send(
          new ListObjectVersionsCommand({
            Bucket: this.bucket,
            Prefix: prefix,
            KeyMarker: keyMarker,
            VersionIdMarker: versionMarker,
          }),
        );
        found = earliestOfLatestKey(found, page.Versions ?? []);
        keyMarker = page.IsTruncated === true ? page.NextKeyMarker : undefined;
        versionMarker = page.IsTruncated === true ? page.NextVersionIdMarker : undefined;
      } while (keyMarker !== undefined);
    } catch (error) {
      throw new ObjectStorageError('anchorList', { cause: error });
    }
    return found;
  }
}
