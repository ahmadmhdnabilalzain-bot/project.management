import { describe, expect, it } from 'vitest';
import { InMemoryObjectStorage } from '../../storage/index.js';
import { deferredDocumentJobs } from './deferred-document-jobs.js';

describe('the storage of the document jobs, before and after it is bound', () => {
  it('says that none is configured, and names the settings', async () => {
    const jobs = deferredDocumentJobs();

    await expect(jobs.storage.readBytes('t/a', 1)).rejects.toThrow('S3_DOCUMENT_ACCESS_KEY_ID');
    expect(() => jobs.maxSourceBytes).toThrow('S3_DOCUMENT_ACCESS_KEY_ID');
  });

  it('reads and writes through what the worker binds', async () => {
    const jobs = deferredDocumentJobs();
    const storage = new InMemoryObjectStorage();
    jobs.bind(storage, 7);

    await jobs.storage.put({ key: 't/a', contentType: 'application/pdf', body: new Uint8Array(3) });

    expect(await jobs.storage.readBytes('t/a', jobs.maxSourceBytes)).toHaveLength(3);
  });
});
