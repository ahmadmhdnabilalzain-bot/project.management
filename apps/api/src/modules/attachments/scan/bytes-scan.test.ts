import { describe, expect, it, vi } from 'vitest';
import type { ObjectStorage } from '../../../platform/storage/index.js';
import { BytesScan } from './bytes-scan.js';
import { ScanFailedError, type VirusScanner } from './virus-scanner.js';

const OWNER = { tenantId: crypto.randomUUID(), ownerId: crypto.randomUUID() };
const FILE = { bytes: new Uint8Array([1]), contentType: 'image/png' };
const REFUSED = new Error('The store refused the removal.');

function scanning(scan: VirusScanner['scan']) {
  const logger = { warn: vi.fn() };
  const stored = () => Promise.resolve();
  const storage = {
    // The copy for the scanner goes through one of the two, by the identity that may write it.
    put: stored,
    putPending: stored,
    delete: () => Promise.reject(REFUSED),
  } as unknown as ObjectStorage;
  const scanner = { scan } as unknown as VirusScanner;
  return { logger, scan: () => new BytesScan(storage, scanner, logger).scan(OWNER, FILE) };
}

describe('a scan whose copy cannot be removed', () => {
  it('still answers what the scanner said, and says that a copy was left', async () => {
    const { scan, logger } = scanning(() => Promise.resolve({ outcome: 'clean' }));

    await expect(scan()).resolves.toEqual({ outcome: 'clean' });
    expect(logger.warn).toHaveBeenCalledWith(
      { errorName: 'Error', objectRef: expect.stringMatching(/^[0-9a-f]{12}$/) as string },
      expect.stringContaining('orphan sweep'),
    );
  });

  it('still fails as the scanner failed', async () => {
    const failure = new ScanFailedError('no scanner');
    const { scan } = scanning(() => Promise.reject(failure));

    await expect(scan()).rejects.toBe(failure);
  });
});
