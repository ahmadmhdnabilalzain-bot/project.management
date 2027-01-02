import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MinioFixture, startMinio } from '../../../../test/support/minio.js';
import { S3ObjectStorage } from '../../../platform/storage/s3-object-storage.js';
import { BytesScan } from './bytes-scan.js';
import { type ScanInput, type ScanVerdict, VirusScanner } from './virus-scanner.js';

/** The shipped policies, as an installation has them: each identity writes only its own keys. */
let minio: MinioFixture;

beforeAll(async () => {
  minio = await startMinio('pm-test-files');
}, 120_000);

afterAll(async () => {
  await minio.stop();
});

/** Reads the copy as the scanner does, with the identity of the API. */
class ReadingScanner extends VirusScanner {
  readonly engine = 'reads-the-copy';
  read = '';
  key = '';

  constructor(private readonly storage: S3ObjectStorage) {
    super();
  }

  override async scan({ key, sizeBytes }: ScanInput): Promise<ScanVerdict> {
    this.key = key;
    this.read = Buffer.from(await this.storage.readBytes(key, sizeBytes)).toString();
    return { outcome: 'clean' };
  }

  override health(): Promise<{ readonly signaturesAt: Date | null }> {
    return Promise.resolve({ signaturesAt: null });
  }
}

describe('a file that arrives in a request body, on storage with the shipped policies', () => {
  it('is handed to the scanner and removed afterwards', async () => {
    const storage = new S3ObjectStorage(minio.config);
    const scanner = new ReadingScanner(storage);

    await new BytesScan(storage, scanner).scan(
      { tenantId: 'tenant', ownerId: 'owner' },
      { bytes: Buffer.from('a stamp image'), contentType: 'image/png' },
    );

    expect(scanner.read).toBe('a stamp image');
    expect(await storage.head(scanner.key)).toBeUndefined();
  });
});
