import { createHash, type Hash, randomBytes } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { setTimeout } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import { testConfig } from './support/attachments-fixtures.js';
import { type MinioFixture, startMinio } from './support/minio.js';

/** The default upload limit, so this follows the configuration. */
const MAX_SIZE = testConfig().attachments.maxSizeBytes;
const MIB = 1_048_576;
/** Sampling follows the bytes hashed, not the clock, so machine speed does not change it. */
const SAMPLE_EVERY = 8 * MIB;
const MAX_LIVE_GROWTH = 16 * MIB;

/** The only shape of `Hash#update` this test meets; every value passed to it has a length. */
interface Updatable {
  update: (this: Hash, data: Buffer, encoding?: BufferEncoding) => Hash;
}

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

/** Vitest does not expose `gc`; without it, garbage not yet collected counts as held memory. */
function forcedGc(): () => void {
  setFlagsFromString('--expose-gc');
  const gc: unknown = runInNewContext('gc');
  if (typeof gc !== 'function') {
    throw new Error('Cannot force a garbage collection, so live memory cannot be measured.');
  }
  return gc as () => void;
}

/**
 * The baseline must not include garbage: the upload's buffer is released only after the event loop
 * turns, and would hide the same amount of growth.
 */
async function settledReading(read: () => number): Promise<number> {
  let previous = read();
  for (let turn = 0; turn < 50; turn += 1) {
    await setTimeout(50);
    const next = read();
    if (previous - next < MIB) {
      return next;
    }
    previous = next;
  }
  throw new Error('Memory did not settle, so live growth cannot be measured.');
}

/** Runs `work`, measuring the memory still reachable each time it has hashed another step. */
async function measureLiveGrowth<T>(work: () => Promise<T>) {
  const gc = forcedGc();
  const live = (): number => {
    // Array buffers are released by a background sweep; the second collection waits for it.
    gc();
    gc();
    const { heapUsed, arrayBuffers } = process.memoryUsage();
    return heapUsed + arrayBuffers;
  };
  const hashPrototype = Object.getPrototypeOf(createHash('sha256')) as Updatable;
  const { update } = hashPrototype;
  const before = await settledReading(live);
  let peak = before;
  let samples = 0;
  let hashed = 0;
  // Replaced by hand: a `vi.spyOn` spy records every argument, which would retain every chunk.
  hashPrototype.update = function (data, encoding) {
    hashed += data.length;
    if (hashed >= (samples + 1) * SAMPLE_EVERY) {
      samples += 1;
      peak = Math.max(peak, live());
    }
    return update.call(this, data, encoding);
  };
  try {
    const result = await work();
    return { result, samples, before, growth: peak - before };
  } finally {
    hashPrototype.update = update;
  }
}

describe('hashing a file of the maximum size', () => {
  it('streams it instead of holding it in memory', async () => {
    const expected = await putRandomFile('t/large');
    const storage = new S3ObjectStorage(minio.config);

    const { result, samples, before, growth } = await measureLiveGrowth(() =>
      storage.digest({ key: 't/large', maxBytes: MAX_SIZE, timeoutMs: 60_000 }),
    );

    process.stdout.write(
      `hashed ${String(MAX_SIZE / MIB)} MiB, ${String(samples)} samples, ` +
        `baseline ${(before / MIB).toFixed(1)} MiB, peak live memory growth ${(growth / MIB).toFixed(1)} MiB\n`,
    );
    expect(result).toEqual({ sizeBytes: MAX_SIZE, sha256: expected });
    expect(growth).toBeLessThan(MAX_LIVE_GROWTH);
    // Proves the measurement ran while the body was being read.
    expect(samples).toBeGreaterThanOrEqual(Math.floor(MAX_SIZE / SAMPLE_EVERY / 2));
  });
});
