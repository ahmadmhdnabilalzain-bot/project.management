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
  type AnchorFault,
  type AuditAnchor,
  type AuditAnchorStore,
  type StoredAnchors,
} from './audit-anchor-store.js';

/** The longest retention floor of the product, 13 years from handover (ADR-0019 D4). */
export const ANCHOR_RETENTION_YEARS = 13;

const SOCKET_IDLE_TIMEOUT_MS = 30_000;
const MAX_ANCHOR_BYTES = 1_024;
/** Anchors read at once. */
const READ_BATCH = 8;
const ROOT = 'audit-anchors/';
const KEY_SHAPE =
  /^audit-anchors\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(\d{4}-\d{2}-\d{2})\.json$/;

const storedAnchor = z.strictObject({
  tenantId: z.uuid(),
  seq: z.int().positive(),
  headHash: z.string().regex(/^[0-9a-f]{64}$/),
  anchoredAt: z.iso.datetime().transform((value) => new Date(value)),
});

const dayOf = (instant: Date): string => instant.toISOString().slice(0, 10);

export const anchorKey = (anchor: Pick<AuditAnchor, 'tenantId' | 'anchoredAt'>): string =>
  `${ROOT}${anchor.tenantId.toLowerCase()}/${dayOf(anchor.anchoredAt)}.json`;

/** The provider's refusal to write over a key that has an object (`If-None-Match: *`). */
const isTaken = (error: unknown): boolean =>
  error instanceof S3ServiceException && [409, 412].includes(error.$metadata.httpStatusCode ?? 0);

interface Version {
  readonly versionId: string;
  readonly etag: string;
  readonly size: number;
}

/** The versions of each key, newest first, as the listing gives them. */
type Versions = Map<string, Version[]>;

function collect(into: Versions, listed: readonly ObjectVersion[]): void {
  for (const { Key, VersionId, ETag, Size } of listed) {
    if (Key === undefined || VersionId === undefined || Size === undefined) {
      throw new Error('The provider omitted a field from a version listing.');
    }
    const versions = into.get(Key) ?? [];
    versions.push({ versionId: VersionId, etag: ETag ?? '', size: Size });
    into.set(Key, versions);
  }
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

  /**
   * One listing of the whole prefix, then one read of each key's first version: versions, not
   * objects, because a later write or a delete marker hides an object and removes nothing locked.
   */
  async read(now: Date): Promise<StoredAnchors> {
    const listed = [...(await this.list())];
    const anchors: StoredAnchors['anchors'][number][] = [];
    const faults: AnchorFault[] = [];
    for (let start = 0; start < listed.length; start += READ_BATCH) {
      const batch = listed.slice(start, start + READ_BATCH);
      const read = await Promise.all(batch.map(([key, versions]) => this.one(key, versions, now)));
      for (const result of read) {
        if (result.anchor !== undefined) {
          anchors.push({ key: result.key, anchor: result.anchor });
        }
        faults.push(...result.faults.map((fault) => ({ key: result.key, fault })));
      }
    }
    return { anchors, faults };
  }

  private async one(
    key: string,
    versions: readonly Version[],
    now: Date,
  ): Promise<{ key: string; anchor?: AuditAnchor; faults: AnchorFault['fault'][] }> {
    const [, tenant, day] = KEY_SHAPE.exec(key) ?? [];
    const first = versions.at(-1);
    if (tenant === undefined || day === undefined || first === undefined) {
      return { key, faults: ['bad_key'] };
    }
    const faults: AnchorFault['fault'][] = [];
    if (versions.some((version) => version.etag !== first.etag)) {
      faults.push('second_anchor');
    }
    if (day > dayOf(now)) {
      faults.push('future_date');
    }
    const anchor = await this.body(key, first);
    if (anchor === undefined) {
      return { key, faults: [...faults, 'unreadable'] };
    }
    if (anchor.tenantId.toLowerCase() !== tenant) {
      faults.push('tenant_mismatch');
    }
    if (dayOf(anchor.anchoredAt) !== day) {
      faults.push('date_mismatch');
    }
    return { key, anchor, faults };
  }

  /** `undefined` for an object that is not an anchor; throws when the store cannot be read. */
  private async body(key: string, version: Version): Promise<AuditAnchor | undefined> {
    if (version.size > MAX_ANCHOR_BYTES) {
      return undefined;
    }
    let text: string | undefined;
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, VersionId: version.versionId }),
      );
      text = await output.Body?.transformToString();
    } catch (error) {
      throw new ObjectStorageError('anchorRead', { cause: error });
    }
    try {
      return storedAnchor.parse(JSON.parse(text ?? ''));
    } catch {
      return undefined;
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

  private async list(): Promise<Versions> {
    const versions: Versions = new Map();
    let keyMarker: string | undefined;
    let versionMarker: string | undefined;
    try {
      do {
        const page = await this.client.send(
          new ListObjectVersionsCommand({
            Bucket: this.bucket,
            Prefix: ROOT,
            KeyMarker: keyMarker,
            VersionIdMarker: versionMarker,
          }),
        );
        collect(versions, page.Versions ?? []);
        keyMarker = page.IsTruncated === true ? page.NextKeyMarker : undefined;
        versionMarker = page.IsTruncated === true ? page.NextVersionIdMarker : undefined;
      } while (keyMarker !== undefined);
    } catch (error) {
      throw new ObjectStorageError('anchorList', { cause: error });
    }
    return versions;
  }
}
