import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ObjectChangedError,
  ObjectMissingError,
  ObjectStorageError,
  ObjectTooLargeError,
} from '../../src/platform/storage/index.js';
import type { UploadBackend } from './attachment-upload-scenarios.js';

/** Behaviour every `ObjectStorage` adapter shares, so the in-memory fake cannot drift from S3. */
export function objectStoragePortScenarios(backend: () => UploadBackend): void {
  async function put(key: string, body: Uint8Array, extra: Record<string, string> = {}) {
    const upload = await backend().storage.presignPut({
      key,
      contentType: 'application/pdf',
      sizeBytes: body.length,
      expiresInSeconds: 60,
    });
    expect(await backend().put(upload, body, extra)).toBe(200);
    return (await backend().storage.head(key))?.etag ?? '';
  }
  const hashOf = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');
  const limits = { maxBytes: 1024, timeoutMs: 10_000 };

  describe('digest', () => {
    it('hashes the stored bytes', async () => {
      const body = randomBytes(1024);
      await put('p/digest', body);

      expect(await backend().storage.digest({ key: 'p/digest', ...limits })).toEqual({
        sizeBytes: 1024,
        sha256: hashOf(body),
      });
    });

    it('stops at the byte limit', async () => {
      await put('p/large', randomBytes(1025));

      await expect(backend().storage.digest({ key: 'p/large', ...limits })).rejects.toBeInstanceOf(
        ObjectTooLargeError,
      );
    });

    it('fails on a missing object', async () => {
      await expect(backend().storage.digest({ key: 'p/none', ...limits })).rejects.toBeInstanceOf(
        ObjectStorageError,
      );
    });
  });

  describe('copy', () => {
    it('keeps only the content type it is given, dropping what the uploader attached', async () => {
      const etag = await put('p/meta', randomBytes(8), {
        'content-encoding': 'gzip',
        'content-type': 'application/pdf',
      });
      expect((await backend().storage.head('p/meta'))?.contentEncoding).toBe('gzip');

      await backend().storage.copy({
        sourceKey: 'p/meta',
        destinationKey: 'p/meta-copy',
        expectedSourceEtag: etag,
        contentType: 'image/png',
      });

      expect(await backend().storage.head('p/meta-copy')).toMatchObject({
        contentType: 'image/png',
        contentEncoding: undefined,
      });
    });

    it('overwrites an existing destination, so callers must pass a fresh key', async () => {
      const etag = await put('p/over-source', new Uint8Array(8).fill(1));
      await put('p/over-target', new Uint8Array(9).fill(2));

      await backend().storage.copy({
        sourceKey: 'p/over-source',
        destinationKey: 'p/over-target',
        expectedSourceEtag: etag,
        contentType: 'application/pdf',
      });

      expect((await backend().storage.head('p/over-target'))?.sizeBytes).toBe(8);
    });

    it('tells a missing source apart from a changed one', async () => {
      const input = {
        destinationKey: 'p/out',
        contentType: 'application/pdf',
        expectedSourceEtag: await put('p/changed', new Uint8Array(8)),
      };
      await put('p/changed', new Uint8Array(9));

      const changed = await backend()
        .storage.copy({ sourceKey: 'p/changed', ...input })
        .catch((error: unknown) => error);
      const missing = await backend()
        .storage.copy({ sourceKey: 'p/never', ...input })
        .catch((error: unknown) => error);

      expect(changed).toBeInstanceOf(ObjectChangedError);
      expect(changed).not.toBeInstanceOf(ObjectMissingError);
      expect(missing).toBeInstanceOf(ObjectMissingError);
    });
  });
}
