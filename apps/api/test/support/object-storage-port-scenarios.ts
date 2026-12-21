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

  describe('list', () => {
    it('pages through a prefix in key order with modification times', async () => {
      const before = Date.now() - 60_000;
      for (const name of ['b', 'a', 'c']) {
        await put(`pending/list/${name}`, randomBytes(4));
      }

      const first = await backend().storage.list({ prefix: 'pending/list/', limit: 2 });
      const rest = await backend().storage.list({
        prefix: 'pending/list/',
        startAfter: first.objects[1]?.key,
        limit: 2,
      });

      expect(first.objects.map((object) => object.key)).toEqual([
        'pending/list/a',
        'pending/list/b',
      ]);
      expect([first.truncated, rest.truncated]).toEqual([true, false]);
      expect(rest.objects.map((object) => object.key)).toEqual(['pending/list/c']);
      expect(rest.objects[0]?.lastModified.getTime()).toBeGreaterThan(before);
    });
  });

  describe('digest', () => {
    it('hashes the stored bytes', async () => {
      const body = randomBytes(1024);
      await put('pending/p/digest', body);

      expect(await backend().storage.digest({ key: 'pending/p/digest', ...limits })).toEqual({
        sizeBytes: 1024,
        sha256: hashOf(body),
      });
    });

    it('stops at the byte limit', async () => {
      await put('pending/p/large', randomBytes(1025));

      await expect(
        backend().storage.digest({ key: 'pending/p/large', ...limits }),
      ).rejects.toBeInstanceOf(ObjectTooLargeError);
    });

    it('fails on a missing object', async () => {
      await expect(
        backend().storage.digest({ key: 'pending/p/none', ...limits }),
      ).rejects.toBeInstanceOf(ObjectStorageError);
    });
  });

  describe('copy', () => {
    it('keeps only the content type it is given, dropping what the uploader attached', async () => {
      const etag = await put('pending/p/meta', randomBytes(8), {
        'content-encoding': 'gzip',
        'content-type': 'application/pdf',
      });
      expect((await backend().storage.head('pending/p/meta'))?.contentEncoding).toBe('gzip');

      await backend().storage.copy({
        sourceKey: 'pending/p/meta',
        destinationKey: 't/p/meta-copy',
        expectedSourceEtag: etag,
        contentType: 'image/png',
      });

      expect(await backend().storage.head('t/p/meta-copy')).toMatchObject({
        contentType: 'image/png',
        contentEncoding: undefined,
      });
    });

    it('overwrites an existing destination, so callers must pass a fresh key', async () => {
      const etag = await put('pending/p/over-source', new Uint8Array(8).fill(1));
      await put('pending/p/over-first', new Uint8Array(9).fill(2));
      await backend().storage.copy({
        sourceKey: 'pending/p/over-first',
        destinationKey: 't/p/over-target',
        expectedSourceEtag: (await backend().storage.head('pending/p/over-first'))?.etag ?? '',
        contentType: 'application/pdf',
      });

      await backend().storage.copy({
        sourceKey: 'pending/p/over-source',
        destinationKey: 't/p/over-target',
        expectedSourceEtag: etag,
        contentType: 'application/pdf',
      });

      expect((await backend().storage.head('t/p/over-target'))?.sizeBytes).toBe(8);
    });

    it('tells a missing source apart from a changed one', async () => {
      const input = {
        destinationKey: 't/p/out',
        contentType: 'application/pdf',
        expectedSourceEtag: await put('pending/p/changed', new Uint8Array(8)),
      };
      await put('pending/p/changed', new Uint8Array(9));

      const changed = await backend()
        .storage.copy({ sourceKey: 'pending/p/changed', ...input })
        .catch((error: unknown) => error);
      const missing = await backend()
        .storage.copy({ sourceKey: 'pending/p/never', ...input })
        .catch((error: unknown) => error);

      expect(changed).toBeInstanceOf(ObjectChangedError);
      expect(changed).not.toBeInstanceOf(ObjectMissingError);
      expect(missing).toBeInstanceOf(ObjectMissingError);
    });
  });
}
