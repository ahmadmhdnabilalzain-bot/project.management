import { randomUUID } from 'node:crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetBucketLifecycleConfigurationCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
  type ServiceOutputTypes,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import { type MinioFixture, startMinio } from './support/minio.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const storedKey = `t/${TENANT}/stored/${randomUUID()}`;
const pendingKey = `pending/${TENANT}/${randomUUID()}`;
const OK = 200;
const FORBIDDEN = 403;
const PENDING_EXPIRY_DAYS = 2;

let minio: MinioFixture;
let uploader: S3Client;
let api: S3Client;

beforeAll(async () => {
  minio = await startMinio();
  uploader = minio.clientFor(minio.config.upload);
  api = minio.clientFor(minio.config);
  await Promise.all(
    [storedKey, pendingKey].map((Key) =>
      minio.client.send(
        new PutObjectCommand({ Bucket: minio.config.bucket, Key, Body: 'checked' }),
      ),
    ),
  );
});

afterAll(async () => {
  uploader.destroy();
  api.destroy();
  await minio.stop();
});

/** The provider's HTTP status, whether the call succeeds or is refused. */
async function statusOf(call: Promise<ServiceOutputTypes>): Promise<number | undefined> {
  try {
    return (await call).$metadata.httpStatusCode;
  } catch (error) {
    return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  }
}

describe('the upload identity, against the shipped policy', () => {
  const Bucket = () => minio.config.bucket;

  it('writes a pending object', async () => {
    const status = await statusOf(
      uploader.send(
        new PutObjectCommand({ Bucket: Bucket(), Key: `pending/${TENANT}/new`, Body: 'x' }),
      ),
    );

    expect(status).toBe(OK);
  });

  it.each<[string, () => Promise<ServiceOutputTypes>]>([
    [
      'read a pending object',
      () => uploader.send(new GetObjectCommand({ Bucket: Bucket(), Key: pendingKey })),
    ],
    [
      'read a stored object',
      () => uploader.send(new GetObjectCommand({ Bucket: Bucket(), Key: storedKey })),
    ],
    [
      'inspect a stored object',
      () => uploader.send(new HeadObjectCommand({ Bucket: Bucket(), Key: storedKey })),
    ],
    ['list the bucket', () => uploader.send(new ListObjectsV2Command({ Bucket: Bucket() }))],
    [
      'list the pending prefix',
      () => uploader.send(new ListObjectsV2Command({ Bucket: Bucket(), Prefix: 'pending/' })),
    ],
    [
      'delete a pending object',
      () => uploader.send(new DeleteObjectCommand({ Bucket: Bucket(), Key: pendingKey })),
    ],
    [
      'overwrite a stored object',
      () =>
        uploader.send(new PutObjectCommand({ Bucket: Bucket(), Key: storedKey, Body: 'changed' })),
    ],
    [
      'write outside every prefix',
      () => uploader.send(new PutObjectCommand({ Bucket: Bucket(), Key: 'other', Body: 'x' })),
    ],
    [
      'fill a pending object from a stored one',
      () =>
        uploader.send(
          new CopyObjectCommand({
            Bucket: Bucket(),
            Key: `pending/${TENANT}/copied`,
            CopySource: `${Bucket()}/${storedKey}`,
          }),
        ),
    ],
  ])('cannot %s', async (_label, call) => {
    expect(await statusOf(call())).toBe(FORBIDDEN);
  });
});

describe('the API identity, against the shipped policy', () => {
  it('reports a missing object as missing, not as forbidden', async () => {
    const storage = new S3ObjectStorage(minio.config);

    expect(await storage.head(`pending/${TENANT}/nothing`)).toBeUndefined();
  });

  it('cannot write under the pending prefix', async () => {
    const status = await statusOf(
      api.send(new PutObjectCommand({ Bucket: minio.config.bucket, Key: pendingKey, Body: 'x' })),
    );

    expect(status).toBe(FORBIDDEN);
  });
});

describe('the application adapter, with the shipped policies', () => {
  async function upload(headers: Record<string, string> = {}): Promise<number> {
    const storage = new S3ObjectStorage(minio.config);
    const slot = await storage.presignPut({
      key: `pending/${TENANT}/${randomUUID()}`,
      contentType: 'application/pdf',
      sizeBytes: 4,
      expiresInSeconds: 60,
    });
    const response = await fetch(slot.url, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', ...headers },
      body: 'body',
    });
    await response.arrayBuffer();
    return response.status;
  }

  it('issues an upload URL that works', async () => {
    expect(await upload()).toBe(OK);
  });

  it('issues a URL that cannot be turned into a copy of another object', async () => {
    const source = { 'x-amz-copy-source': `${minio.config.bucket}/${storedKey}` };

    expect(await upload(source)).toBe(FORBIDDEN);
  });
});

describe('the shipped lifecycle rule', () => {
  it('is accepted by the store and covers the pending prefix only', async () => {
    const applied = await minio.client.send(
      new GetBucketLifecycleConfigurationCommand({ Bucket: minio.config.bucket }),
    );

    expect(applied.Rules).toMatchObject([
      {
        Status: 'Enabled',
        Filter: { Prefix: 'pending/' },
        Expiration: { Days: PENDING_EXPIRY_DAYS },
      },
    ]);
  });
});
