import { describe } from 'vitest';
import { InMemoryObjectStorage, type PresignedRequest } from '../src/platform/storage/index.js';
import { type UploadBackend, uploadScenarios } from './support/attachment-upload-scenarios.js';
import { objectStoragePortScenarios } from './support/object-storage-port-scenarios.js';

/**
 * Stands in for a permissive provider in front of the in-memory store: it honours a content
 * encoding and a server-side source that the presigned URL never signed.
 */
function memoryBackend(): UploadBackend {
  const storage = new InMemoryObjectStorage();
  return {
    storage,
    put(upload: PresignedRequest, body, extraHeaders = {}) {
      const key = new URL(upload.url).pathname.slice(1);
      const source = extraHeaders['x-amz-copy-source'];
      const encoding = extraHeaders['content-encoding'];
      storage.simulateUpload(
        key,
        (source === undefined ? undefined : storage.read(source)) ?? body,
        upload.headers['content-type'],
        encoding === undefined ? {} : { contentEncoding: encoding },
      );
      return Promise.resolve(200);
    },
    sourceOf: (key) => key,
    keys: (prefix) => Promise.resolve(storage.keys().filter((key) => key.startsWith(prefix))),
    read: (key) => Promise.resolve(storage.read(key)),
  };
}

describe('attachment uploads against the in-memory store', () => {
  const backend = memoryBackend();
  uploadScenarios(() => backend);
  objectStoragePortScenarios(() => backend);
});
