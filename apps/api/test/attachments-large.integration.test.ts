import { createHash, randomBytes } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import { testConfig } from './support/attachments-fixtures.js';
import { type MinioFixture, startMinio } from './support/minio.js';

/** The default upload limit, so this follows the configuration. */
const MAX_SIZE = testConfig().attachments.maxSizeBytes;
const MIB = 1_048_576;

let minio: MinioFixture;

beforeAll(async () => {
  minio = await startMinio();
});

afterAll(async () => {
  await minio.stop();
});

/** A separate function, so the file's buffer is unreachable before memory is measured. */
async function putRandomFile(key: string): Promise<string> {
  const body = randomBytes(MAX_SIZE);
  await minio.client.send(
    new PutObjectCommand({ Bucket: minio.config.bucket, Key: key, Body: body }),
  );
  return createHash('sha256').update(body).digest('hex');
}

describe('hashing a file of the maximum size', () => {
  it('streams it instead of holding it in memory', async () => {
    const expected = await putRandomFile('large');
    const storage = new S3ObjectStorage(minio.config);
    const held = (): number => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
    globalThis.gc?.();
    const before = held();
    let peak = before;
    const sampler = setInterval(() => {
      peak = Math.max(peak, held());
    }, 2);

    const started = performance.now();
    const digest = await storage.digest({ key: 'large', maxBytes: MAX_SIZE, timeoutMs: 60_000 });
    const elapsedMs = performance.now() - started;
    clearInterval(sampler);
    peak = Math.max(peak, held());

    process.stdout.write(
      `hashed ${String(MAX_SIZE / MIB)} MiB in ${elapsedMs.toFixed(0)} ms, ` +
        `peak heap+buffers growth ${((peak - before) / MIB).toFixed(1)} MiB\n`,
    );
    expect(digest).toEqual({ sizeBytes: MAX_SIZE, sha256: expected });
    // Well under the file size: chunks are released as the hash consumes them.
    expect(peak - before).toBeLessThan(MAX_SIZE * 0.75);
  });
});
