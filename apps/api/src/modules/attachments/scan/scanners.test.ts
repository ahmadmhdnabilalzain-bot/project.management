import { describe, expect, it } from 'vitest';
import { InMemoryObjectStorage, ObjectStorageError } from '../../../platform/storage/index.js';
import { EICAR_TEST_STRING, LocalSignatureScanner } from './local-signature-scanner.js';
import { ScannerNotConfigured } from './scanner-not-configured.js';
import { ScanFailedError } from './virus-scanner.js';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function scannerWith(maxBytes = 1_000_000) {
  const storage = new InMemoryObjectStorage();
  return { storage, scanner: new LocalSignatureScanner(storage, maxBytes) };
}

describe('LocalSignatureScanner', () => {
  it('calls an ordinary file clean', async () => {
    const { storage, scanner } = scannerWith();
    const content = bytes('Site plan, level 3');
    storage.simulateUpload('k', content.length, 'application/pdf', content);

    await expect(scanner.scan({ key: 'k', sizeBytes: content.length })).resolves.toEqual({
      outcome: 'clean',
    });
  });

  it.each([
    ['alone', EICAR_TEST_STRING],
    ['inside other bytes', `before ${EICAR_TEST_STRING} after`],
    ['at the very end', `padding${EICAR_TEST_STRING}`],
  ])('recognises the EICAR test string %s', async (_label, text) => {
    const { storage, scanner } = scannerWith();
    const content = bytes(text);
    storage.simulateUpload('k', content.length, 'text/plain', content);

    const verdict = await scanner.scan({ key: 'k', sizeBytes: content.length });

    expect(verdict).toEqual({ outcome: 'infected', signature: 'Eicar-Test-Signature' });
  });

  it('does not call a near miss infected', async () => {
    const { storage, scanner } = scannerWith();
    const content = bytes(EICAR_TEST_STRING.slice(0, -1));
    storage.simulateUpload('k', content.length, 'text/plain', content);

    await expect(scanner.scan({ key: 'k', sizeBytes: content.length })).resolves.toEqual({
      outcome: 'clean',
    });
  });

  it('fails, rather than guessing clean, for a file larger than it will read', async () => {
    const { storage, scanner } = scannerWith(10);
    storage.simulateUpload('k', 50, 'application/pdf');

    const attempt = scanner.scan({ key: 'k', sizeBytes: 50 });

    await expect(attempt).rejects.toBeInstanceOf(ScanFailedError);
    await expect(attempt).rejects.toMatchObject({ reason: 'too_large' });
  });

  it('fails when the object cannot be read', async () => {
    const { scanner } = scannerWith();

    const attempt = scanner.scan({ key: 'missing', sizeBytes: 1 });

    await expect(attempt).rejects.toMatchObject({ reason: 'read_failed' });
    await expect(attempt).rejects.toHaveProperty(
      'cause',
      expect.any(ObjectStorageError) as unknown,
    );
  });
});

describe('ScannerNotConfigured', () => {
  it('never says clean: every scan fails', async () => {
    const attempt = new ScannerNotConfigured().scan();

    await expect(attempt).rejects.toBeInstanceOf(ScanFailedError);
    await expect(attempt).rejects.toMatchObject({ reason: 'no_scanner_configured' });
  });
});
