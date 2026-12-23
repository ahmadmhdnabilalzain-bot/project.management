import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MinioFixture, startMinio } from './support/minio.js';

// The shipped policy of the document jobs, against a real S3-compatible server.

const BUCKET = 'pm-test-files';
const STORED = 't/tenant/project/stored/file';
const OUTSIDE = ['pending/tenant/project/file', 't/tenant/project/other/file', 'elsewhere'];
let minio: MinioFixture;

beforeAll(async () => {
  minio = await startMinio(BUCKET);
  await minio.client.send(new PutObjectCommand({ Bucket: BUCKET, Key: STORED, Body: 'source' }));
});

afterAll(async () => {
  await minio.stop();
});

const denied = { name: 'AccessDenied' };
const asJobs = () => minio.clientFor(minio.documents);
const put = (Key: string) =>
  asJobs().send(new PutObjectCommand({ Bucket: BUCKET, Key, Body: 'copy' }));

describe('the storage identity of the document jobs', () => {
  it('reads a stored file and writes a copy beside it', async () => {
    const read = await asJobs().send(new GetObjectCommand({ Bucket: BUCKET, Key: STORED }));

    expect(await read.Body?.transformToString()).toBe('source');
    await expect(put(`${STORED}-copy`)).resolves.toBeDefined();
  });

  it('reads nothing under pending/, where uploads not yet checked are', async () => {
    const key = 'pending/tenant/project/file';
    await minio.client.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: 'unscanned' }));

    await expect(
      asJobs().send(new GetObjectCommand({ Bucket: BUCKET, Key: key })),
    ).rejects.toMatchObject(denied);
  });

  it.each(OUTSIDE)('writes nothing at %s', async (key) => {
    await expect(put(key)).rejects.toMatchObject(denied);
  });

  it('lists nothing and deletes nothing', async () => {
    await expect(asJobs().send(new ListObjectsV2Command({ Bucket: BUCKET }))).rejects.toMatchObject(
      denied,
    );
    await expect(
      asJobs().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: STORED })),
    ).rejects.toMatchObject(denied);
  });
});
