import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MinioFixture, startMinio } from '../../../test/support/minio.js';
import { ObjectChangedError, ObjectStorageError, ObjectTooLargeError } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

/**
 * Runs the adapter against a real S3-compatible server (MinIO), including the signature
 * checks that unit tests cannot cover.
 */
let minio: MinioFixture;
let storage: S3ObjectStorage;

beforeAll(async () => {
  minio = await startMinio('pm-test-files');
  storage = new S3ObjectStorage(minio.unrestricted);
});

afterAll(async () => {
  await minio.stop();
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

  it('reads an object back byte for byte, up to the size the caller allows', async () => {
    await put('t/x/stored/read', new Uint8Array([1, 2, 3, 4]));

    expect([...(await storage.readBytes('t/x/stored/read', 4))]).toEqual([1, 2, 3, 4]);
  });

  it('stores bytes of its own, over what was there, with the given type', async () => {
    const key = 't/x/stored/made';
    const write = (bytes: number[]) =>
      storage.put({ key, contentType: 'application/pdf', body: new Uint8Array(bytes) });

    await write([1]);
    await write([2, 3]);

    expect([...(await storage.readBytes(key, 4))]).toEqual([2, 3]);
    expect(await storage.head(key)).toMatchObject({ contentType: 'application/pdf' });
  });

  it('refuses to read an object larger than the caller allows, without downloading it', async () => {
    await put('t/x/stored/big', new Uint8Array(32));

    await expect(storage.readBytes('t/x/stored/big', 31)).rejects.toBeInstanceOf(
      ObjectTooLargeError,
    );
  });

  it('fails with a storage error when the object to read does not exist', async () => {
    await expect(storage.readBytes('t/x/stored/absent', 10)).rejects.toBeInstanceOf(
      ObjectStorageError,
    );
  });
});
