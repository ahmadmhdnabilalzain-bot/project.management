import { randomBytes } from 'node:crypto';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectChangedError } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

/**
 * Runs the adapter against a real S3-compatible server (MinIO), including the signature
 * checks that unit tests cannot cover. Keep the image in sync with infra/docker/docker-compose.yml.
 * Credentials are random per run; nothing here is a real secret.
 */
const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';
const BUCKET = 'pm-test-files';

let container: StartedTestContainer;
let storage: S3ObjectStorage;

beforeAll(async () => {
  const accessKeyId = `test${randomBytes(6).toString('hex')}`;
  const secretAccessKey = randomBytes(18).toString('hex');
  container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
    .withCommand(['server', '/data'])
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/live', 9000))
    .start();
  const config = {
    endpoint: `http://${container.getHost()}:${String(container.getMappedPort(9000))}`,
    region: 'us-east-1',
    bucket: BUCKET,
    forcePathStyle: true,
    accessKeyId,
    secretAccessKey,
    upload: { accessKeyId, secretAccessKey },
  };
  await new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  }).send(new CreateBucketCommand({ Bucket: BUCKET }));
  storage = new S3ObjectStorage(config);
});

afterAll(async () => {
  await container.stop();
});

async function put(
  key: string,
  body: Uint8Array,
  contentType = 'application/pdf',
  signedSize = body.length,
) {
  const request = await storage.presignPut({
    key,
    contentType,
    sizeBytes: signedSize,
    expiresInSeconds: 60,
  });
  return fetch(request.url, { method: 'PUT', headers: { 'content-type': contentType }, body });
}

describe('S3ObjectStorage against MinIO', () => {
  it('accepts an upload that matches the signed type and length, and reports it by HEAD', async () => {
    const response = await put('t/x/pending/ok', new Uint8Array(32));

    expect(response.status).toBe(200);
    expect(await storage.head('t/x/pending/ok')).toMatchObject({
      sizeBytes: 32,
      contentType: 'application/pdf',
    });
  });

  it('refuses an upload whose length differs from the signed length', async () => {
    const response = await put('t/x/pending/long', new Uint8Array(64), 'application/pdf', 32);

    expect(response.status).toBe(403);
    expect(await storage.head('t/x/pending/long')).toBeUndefined();
  });

  it('refuses an upload whose content type differs from the signed type', async () => {
    const request = await storage.presignPut({
      key: 't/x/pending/type',
      contentType: 'application/pdf',
      sizeBytes: 8,
      expiresInSeconds: 60,
    });

    const response = await fetch(request.url, {
      method: 'PUT',
      headers: { 'content-type': 'text/html' },
      body: new Uint8Array(8),
    });

    expect(response.status).toBe(403);
  });

  it('reports a missing object as undefined rather than an error', async () => {
    expect(await storage.head('t/x/pending/never-uploaded')).toBeUndefined();
  });

  it('copies exactly the inspected bytes and keeps the content type', async () => {
    await put('t/x/pending/copy', new Uint8Array(16), 'image/png');
    const inspected = await storage.head('t/x/pending/copy');

    await storage.copy({
      sourceKey: 't/x/pending/copy',
      destinationKey: 't/x/stored/copy',
      expectedSourceEtag: inspected?.etag ?? '',
      contentType: 'image/png',
    });

    expect(await storage.head('t/x/stored/copy')).toMatchObject({
      sizeBytes: 16,
      contentType: 'image/png',
    });
  });

  it('refuses to copy an object that was replaced after it was inspected', async () => {
    await put('t/x/pending/swap', new Uint8Array(16));
    const inspected = await storage.head('t/x/pending/swap');
    await put('t/x/pending/swap', new Uint8Array(17), 'application/pdf');

    const attempt = storage.copy({
      sourceKey: 't/x/pending/swap',
      destinationKey: 't/x/stored/swap',
      expectedSourceEtag: inspected?.etag ?? '',
      contentType: 'application/pdf',
    });

    await expect(attempt).rejects.toBeInstanceOf(ObjectChangedError);
    expect(await storage.head('t/x/stored/swap')).toBeUndefined();
  });

  it('refuses to copy an object that does not exist', async () => {
    const attempt = storage.copy({
      sourceKey: 't/x/pending/ghost',
      destinationKey: 't/x/stored/ghost',
      expectedSourceEtag: '"nope"',
      contentType: 'application/pdf',
    });

    await expect(attempt).rejects.toBeInstanceOf(ObjectChangedError);
  });

  it('serves a download that forces a save dialog and a neutral content type', async () => {
    await put('t/x/stored/dl', new Uint8Array(4).fill(7));
    const link = await storage.presignGet({
      key: 't/x/stored/dl',
      expiresInSeconds: 60,
      contentDisposition: 'attachment; filename="plan.pdf"',
      responseContentType: 'application/octet-stream',
    });

    const response = await fetch(link.url);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="plan.pdf"');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([7, 7, 7, 7]);
  });

  it('deletes an object, and deleting it again still succeeds', async () => {
    await put('t/x/pending/del', new Uint8Array(4));

    await storage.delete('t/x/pending/del');
    await storage.delete('t/x/pending/del');

    expect(await storage.head('t/x/pending/del')).toBeUndefined();
  });
});
