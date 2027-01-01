/**
 * ClamAV behind the {@link VirusScanner} port (RULINGS §15): the object is read from storage and
 * passed on to clamd with `INSTREAM`, so no file is held in memory.
 *
 * Only a plain `OK` is clean. clamd says `OK` for what it skipped unless it is told otherwise, so
 * the deployment sets `AlertExceedsMax` and `AlertEncrypted`
 * (`infra/helm/pm-platform/files/clamav`); this adapter turns those answers into a refusal.
 */
import { type ObjectStorage, ObjectStorageError } from '../../../platform/storage/index.js';
import { completionLeaseMs } from '../attachment.completion-admission.js';
import { ClamdConnection, type ClamdLimits } from './clamd-connection.js';
import {
  ScanFailedError,
  type ScanInput,
  type ScanVerdict,
  VirusScanner,
} from './virus-scanner.js';

export interface ClamavLimits extends ClamdLimits {
  /** For one whole scan, from the first byte sent to the verdict. */
  readonly scanTimeoutMs: number;
  /** Must not exceed clamd's `StreamMaxLength`, `MaxFileSize` and `MaxScanSize`. */
  readonly maxScanBytes: number;
}

/** A scan ends this long before its file's lease runs out, so no second scan starts beside it. */
const LEASE_HEADROOM_MS = 60_000;
/** clamd's version line carries the date of its signature database after the second slash. */
const VERSION_DATE = /^[^/]+\/\d+\/(.+)$/;

export class ClamavScanner extends VirusScanner {
  readonly engine = 'clamav';

  constructor(
    private readonly storage: Pick<ObjectStorage, 'readStream'>,
    private readonly limits: ClamavLimits,
  ) {
    super();
  }

  async scan(input: ScanInput): Promise<ScanVerdict> {
    if (input.sizeBytes > this.limits.maxScanBytes) {
      throw new ScanFailedError('too_large');
    }
    const deadline = AbortSignal.timeout(
      Math.min(this.limits.scanTimeoutMs, completionLeaseMs(input.sizeBytes) - LEASE_HEADROOM_MS),
    );
    const connection = await ClamdConnection.open(this.limits, deadline);
    try {
      await connection.send('zINSTREAM\0');
      const sentWhole = await this.pass(input, connection, deadline);
      const verdict = verdictOf(await connection.answer());
      // clamd cannot have found a part clean that it was still waiting for.
      if (!sentWhole && verdict.outcome === 'clean') {
        throw new ScanFailedError('scanner_error');
      }
      return verdict;
    } finally {
      connection.close();
    }
  }

  override async health(): Promise<{ readonly signaturesAt: Date | null }> {
    const connection = await ClamdConnection.open(
      this.limits,
      AbortSignal.timeout(this.limits.connectTimeoutMs),
    );
    try {
      await connection.send('zVERSION\0');
      const date = VERSION_DATE.exec(await connection.answer())?.[1];
      const signaturesAt = date === undefined ? null : new Date(`${date} UTC`);
      return {
        signaturesAt:
          signaturesAt === null || Number.isNaN(signaturesAt.getTime()) ? null : signaturesAt,
      };
    } catch (error) {
      // Here nothing about a file is judged: whatever went wrong, the scanner did not answer.
      throw new ScanFailedError('scanner_unreachable', { cause: error });
    } finally {
      connection.close();
    }
  }

  /**
   * Each piece goes out behind its length; a length of zero ends the stream. False when clamd
   * answered before all of it was sent.
   */
  private async pass(
    { key, sizeBytes }: ScanInput,
    connection: ClamdConnection,
    deadline: AbortSignal,
  ): Promise<boolean> {
    let sent = 0;
    try {
      for await (const chunk of this.storage.readStream(key, deadline)) {
        sent += chunk.length;
        if (sent > sizeBytes) break;
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        await connection.send(length);
        await connection.send(chunk);
        if (connection.isAnswered) return false;
      }
    } catch (error) {
      if (error instanceof ObjectStorageError) {
        throw new ScanFailedError('read_failed', { cause: error });
      }
      throw error;
    }
    // Judging part of a file, or more than was recorded, would say nothing about what is served.
    if (sent !== sizeBytes) {
      throw new ScanFailedError('read_failed');
    }
    if (connection.isAnswered) return false;
    await connection.send(Buffer.alloc(4));
    return true;
  }
}

function verdictOf(answer: string): ScanVerdict {
  if (answer === 'stream: OK') {
    return { outcome: 'clean' };
  }
  const signature = /^stream: (.+) FOUND$/.exec(answer)?.[1];
  if (signature !== undefined) {
    if (signature.startsWith('Heuristics.Limits.Exceeded')) {
      throw new ScanFailedError('limit_exceeded');
    }
    return signature.startsWith('Heuristics.Encrypted.')
      ? { outcome: 'encrypted' }
      : { outcome: 'infected', signature };
  }
  throw new ScanFailedError(
    answer.startsWith('INSTREAM size limit exceeded') ? 'too_large' : 'scanner_error',
  );
}
