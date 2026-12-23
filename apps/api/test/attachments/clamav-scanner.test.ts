import { afterEach, describe, expect, it } from 'vitest';
import { ClamavScanner } from '../../src/modules/attachments/scan/clamav-scanner.js';
import { EICAR_TEST_STRING } from '../../src/modules/attachments/scan/local-signature-scanner.js';
import { ScanFailedError } from '../../src/modules/attachments/scan/virus-scanner.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { type FakeClamd, type FakeClamdOptions, startFakeClamd } from '../support/fake-clamd.js';

let server: FakeClamd | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const limits = {
  host: '127.0.0.1',
  connectTimeoutMs: 1_000,
  idleTimeoutMs: 300,
  scanTimeoutMs: 1_000,
  maxScanBytes: 64 * 1024 * 1024,
};

async function setup(
  content: string | number,
  options: FakeClamdOptions = {},
  overrides: Partial<typeof limits> = {},
) {
  server = await startFakeClamd(options);
  const storage = new InMemoryObjectStorage();
  const body = typeof content === 'string' ? Buffer.from(content) : Buffer.alloc(content, 7);
  storage.simulateUpload('k', body, 'application/pdf');
  const scanner = new ClamavScanner(storage, { ...limits, ...overrides, port: server.port });
  return { storage, scanner, body, input: { key: 'k', sizeBytes: body.length } };
}

const failure = async (attempt: Promise<unknown>) => {
  const error: unknown = await attempt.then(
    () => {
      throw new Error('a verdict was given');
    },
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ScanFailedError);
  const { reason, isOutage } = error as ScanFailedError;
  return { reason, isOutage };
};

describe('ClamavScanner', () => {
  it('sends the stored bytes and calls a plain OK clean', async () => {
    const { scanner, input, body } = await setup(3_000_000);

    await expect(scanner.scan(input)).resolves.toEqual({ outcome: 'clean' });
    expect(server?.streams).toHaveLength(1);
    expect(server?.streams[0]?.equals(body)).toBe(true);
  });

  it('reports a detection with its name', async () => {
    const { scanner, input } = await setup(EICAR_TEST_STRING);

    await expect(scanner.scan(input)).resolves.toEqual({
      outcome: 'infected',
      signature: 'Eicar-Test-Signature',
    });
  });

  it.each([
    'Heuristics.Encrypted.Zip',
    'Heuristics.Encrypted.PDF',
    'Heuristics.Encrypted.RAR',
    'Heuristics.Encrypted.Doc',
  ])('calls %s an encrypted file, neither clean nor infected', async (name) => {
    const { scanner, input } = await setup('locked', { reply: () => `stream: ${name} FOUND` });

    await expect(scanner.scan(input)).resolves.toEqual({ outcome: 'encrypted' });
  });

  it.each([
    ['Heuristics.Limits.Exceeded.MaxFileSize FOUND', 'limit_exceeded'],
    ['Heuristics.Limits.Exceeded.MaxScanSize FOUND', 'limit_exceeded'],
    ['Heuristics.Limits.Exceeded.MaxRecursion FOUND', 'limit_exceeded'],
    ["Can't allocate memory ERROR", 'scanner_error'],
    ['OK, mostly', 'scanner_error'],
    ['', 'scanner_error'],
  ])('never calls the answer %j clean', async (text, reason) => {
    const { scanner, input } = await setup('plans', { reply: () => `stream: ${text}` });

    await expect(failure(scanner.scan(input))).resolves.toEqual({ reason, isOutage: false });
  });

  it.each([
    ['stream: OK', 'clean'],
    ['stream: Eicar-Test-Signature FOUND', 'found'],
  ])(
    'judges %j sent before the whole file was in as %s or an error, never clean',
    async (early) => {
      server = await startFakeClamd({ answerEarly: early });
      // Slow enough for the answer to arrive while the file is still being read.
      const storage = {
        async *readStream() {
          for (let piece = 0; piece < 3; piece += 1) {
            yield Buffer.alloc(1_000, 7);
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        },
      };
      const scanner = new ClamavScanner(storage, { ...limits, port: server.port });
      const attempt = scanner.scan({ key: 'k', sizeBytes: 3_000 });

      if (early === 'stream: OK') {
        await expect(failure(attempt)).resolves.toEqual({
          reason: 'scanner_error',
          isOutage: false,
        });
      } else {
        await expect(attempt).resolves.toMatchObject({ outcome: 'infected' });
      }
    },
  );

  it('reports the refusal of a stream that is too long', async () => {
    const { scanner, input } = await setup(2_000_000, { streamMaxLength: 1_000 });

    await expect(failure(scanner.scan(input))).resolves.toEqual({
      reason: 'too_large',
      isOutage: false,
    });
  });

  it('refuses a file above the scan limit without asking the scanner', async () => {
    const { scanner, input } = await setup(2_000, {}, { maxScanBytes: 1_000 });

    await expect(failure(scanner.scan(input))).resolves.toMatchObject({ reason: 'too_large' });
    expect(server?.streams).toHaveLength(0);
  });

  it('spends no attempt when nothing listens', async () => {
    const { scanner, input } = await setup('plans');
    await server?.close();

    await expect(failure(scanner.scan(input))).resolves.toEqual({
      reason: 'scanner_unreachable',
      isOutage: true,
    });
  });

  it('spends no attempt when the scanner takes nothing in', async () => {
    const { scanner, input } = await setup(
      32 * 1024 * 1024,
      { stopReading: true },
      {
        scanTimeoutMs: 10_000,
      },
    );

    await expect(failure(scanner.scan(input))).resolves.toEqual({
      reason: 'scanner_stalled',
      isOutage: true,
    });
  });

  it('spends an attempt when the line drops with no answer', async () => {
    const { scanner, input } = await setup('plans', { reply: () => ({ do: 'drop' }) });

    await expect(failure(scanner.scan(input))).resolves.toEqual({
      reason: 'scanner_dropped',
      isOutage: false,
    });
  });

  it('gives up on a scan that outlasts its time limit', async () => {
    const { scanner, input } = await setup('plans', { reply: () => ({ do: 'hang' }) });

    await expect(failure(scanner.scan(input))).resolves.toEqual({
      reason: 'scan_timeout',
      isOutage: false,
    });
  });

  it('treats a missing object as an outage', async () => {
    const { scanner } = await setup('plans');

    await expect(failure(scanner.scan({ key: 'gone', sizeBytes: 5 }))).resolves.toEqual({
      reason: 'read_failed',
      isOutage: true,
    });
  });

  it.each([
    ['shorter', 100],
    ['longer', 1],
  ])('never calls a stored object %s than recorded clean', async (_what, sizeBytes) => {
    const { scanner } = await setup('ten bytes!');

    await expect(failure(scanner.scan({ key: 'k', sizeBytes }))).resolves.toMatchObject({
      reason: 'read_failed',
    });
  });

  it('answers when its signatures are from', async () => {
    const { scanner } = await setup('x', {
      version: 'ClamAV 1.4.3/27650/Wed Aug 27 10:20:00 2026',
    });

    await expect(scanner.health()).resolves.toEqual({
      signaturesAt: new Date('2026-08-27T10:20:00Z'),
    });
  });

  it('has no signature date when the version names none', async () => {
    const { scanner } = await setup('x');

    await expect(scanner.health()).resolves.toEqual({ signaturesAt: null });
  });

  it('reports an outage when asked for its health and nothing listens', async () => {
    const { scanner } = await setup('x');
    await server?.close();

    await expect(failure(scanner.health())).resolves.toMatchObject({ isOutage: true });
  });
});
