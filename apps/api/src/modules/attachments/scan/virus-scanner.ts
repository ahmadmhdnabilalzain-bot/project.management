/**
 * Malware scanning behind a port (ADR-0007, threat model T-19). A file is unusable until a
 * scanner says it is clean. The port is deliberately small so a real engine (ClamAV or a vendor
 * service, run in an isolated container) can replace the local adapter without touching the
 * service: it receives an object key and answers with a verdict, or says it could not decide.
 */

export type ScanVerdict =
  | { readonly outcome: 'clean' }
  /** `signature` names the detection for the audit log; it never reaches an API client. */
  | { readonly outcome: 'infected'; readonly signature: string }
  /** The content is locked with a password, so nothing can say what it holds: it is refused. */
  | { readonly outcome: 'encrypted' };

export interface ScanInput {
  /** Object key of the quarantined (server-owned) copy. */
  readonly key: string;
  readonly sizeBytes: number;
}

/** Reasons that say nothing about the file: the scanner or the storage could not be used. */
const OUTAGE_REASONS: ReadonlySet<string> = new Set([
  'no_scanner_configured',
  'read_failed',
  'scanner_unreachable',
  'scanner_stalled',
]);

/** The scanner could not reach a verdict. The file stays unserved and may be scanned again. */
export class ScanFailedError extends Error {
  /** A short machine-readable reason for logs: `too_large`, `read_failed`, `no_scanner_configured`, ... */
  readonly reason: string;

  constructor(reason: string, options?: { readonly cause?: unknown }) {
    super(`The scan did not reach a verdict (${reason}).`, options);
    this.name = 'ScanFailedError';
    this.reason = reason;
  }

  /** True when the upload should wait for the scanner, not spend one of its attempts (RULINGS §15). */
  get isOutage(): boolean {
    return OUTAGE_REASONS.has(this.reason);
  }
}

export abstract class VirusScanner {
  /** Names the engine in logs, so a run can be traced to the adapter that produced it. */
  abstract readonly engine: string;
  /** Resolves with a verdict, or rejects with {@link ScanFailedError}. Never resolves "clean" by default. */
  abstract scan(input: ScanInput): Promise<ScanVerdict>;

  /**
   * Whether the engine answers now, and from when its signatures are (`null` when it does not
   * say). Rejects with {@link ScanFailedError} when it cannot be reached.
   */
  health(): Promise<{ readonly signaturesAt: Date | null }> {
    return Promise.resolve({ signaturesAt: null });
  }
}
