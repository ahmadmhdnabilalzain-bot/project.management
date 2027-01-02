import { Outbox } from '../../events/outbox.js';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryObjectStorage, ObjectStorageError, S3ObjectStorage } from '../../storage/index.js';
import { canonicalCopyConsumer } from './canonical-copy.consumer.js';

const bytes = new TextEncoder().encode('%PDF-1.7 source');
const source = {
  jobId: '00000000-0000-4000-8000-000000000001',
  tenantId: '00000000-0000-4000-8000-000000000002',
  projectId: '00000000-0000-4000-8000-000000000003',
  recordType: 'drawing-revision',
  storageKey: 't/a/stored/source',
  sha256: createHash('sha256').update(bytes).digest('hex'),
};

describe('a canonical copy job that runs out of time', () => {
  it('hands its signal to every call that moves a file', async () => {
    const storage = new InMemoryObjectStorage();
    await storage.put({ key: source.storageKey, contentType: 'application/pdf', body: bytes });
    const read = vi.spyOn(storage, 'readBytes');
    const put = vi.spyOn(storage, 'put');
    const consumer = canonicalCopyConsumer({
      outbox: new Outbox(),
      compositor: {
        canonicalize: () =>
          Promise.resolve({ canonical: bytes, hiddenLayers: 0, omittedMarks: 0, pageCount: 1 }),
      },
      storage,
      maxSourceBytes: 1024,
    });
    const { signal } = new AbortController();

    await consumer.effect({ input: source, effectId: source.jobId, signal });

    expect(read).toHaveBeenCalledWith(source.storageKey, 1024, signal);
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ signal }));
  });

  it('stops the store client before it asks anything', async () => {
    const storage = new S3ObjectStorage({
      endpoint: 'http://storage.invalid:9000',
      region: 'us-east-1',
      bucket: 'files',
      forcePathStyle: true,
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-key-value',
      upload: { accessKeyId: 'test-upload-id', secretAccessKey: 'test-upload-value' },
    });
    const signal = AbortSignal.abort();
    const aborted = (error: unknown) =>
      error instanceof ObjectStorageError && (error.cause as Error).name === 'AbortError';

    await expect(storage.readBytes('t/a', 1, signal)).rejects.toSatisfy(aborted);
    await expect(
      storage.put({ key: 't/a', contentType: 'application/pdf', body: bytes, signal }),
    ).rejects.toSatisfy(aborted);
  });
});
