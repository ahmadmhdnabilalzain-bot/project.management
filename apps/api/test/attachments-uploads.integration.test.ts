import { GetObjectCommand, ListObjectsV2Command, NoSuchKey } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe } from 'vitest';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import { type UploadBackend, uploadScenarios } from './support/attachment-upload-scenarios.js';
import { objectStoragePortScenarios } from './support/object-storage-port-scenarios.js';
import { type MinioFixture, startMinio } from './support/minio.js';

let minio: MinioFixture;
let backend: UploadBackend;

beforeAll(async () => {
  minio = await startMinio();
  const { client, config } = minio;
  backend = {
    storage: new S3ObjectStorage(minio.unrestricted),
    async put(upload, body, extraHeaders = {}) {
      const response = await fetch(upload.url, {
        method: 'PUT',
        headers: { 'content-type': upload.headers['content-type'] ?? '', ...extraHeaders },
        body,
      });
      await response.arrayBuffer();
      return response.status;
    },
    sourceOf: (key) => `${config.bucket}/${key}`,
    async keys(prefix) {
      const listed = await client.send(
        new ListObjectsV2Command({ Bucket: config.bucket, Prefix: prefix }),
      );
      return (listed.Contents ?? []).map((object) => object.Key ?? '').sort();
    },
    async read(key) {
      try {
        const found = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
        return await found.Body?.transformToByteArray();
      } catch (error) {
        if (error instanceof NoSuchKey) {
          return undefined;
        }
        throw error;
      }
    },
  };
});

afterAll(async () => {
  await minio.stop();
});

describe('attachment uploads against a real S3-compatible server', () => {
  uploadScenarios(() => backend);
  objectStoragePortScenarios(() => backend);
});
