/**
 * Malware scanning behind a port (ADR-0007, threat model T-19). A file is unusable until a
 * scanner says it is clean. The port is deliberately small so a real engine (ClamAV or a vendor
 * service, run in an isolated container) can replace the local adapter without touching the
 * service: it receives an object key and answers with a verdict, or says it could not decide.
 */

export type ScanVerdict =
  | { readonly outcome: 'clean' }
  /** `signature` names the detection for the audit log; it never reaches an API client. */
  | { readonly outcome: 'infected'; readonly signature: string };

export interface ScanInput {
  /** Object key of the quarantined (server-owned) copy. */
  readonly key: string;
  readonly sizeBytes: number;
}

/** The scanner could not reach a verdict. The file stays unserved and may be scanned again. */
export class ScanFailedError extends Error {
  /** A short machine-readable reason for logs: `too_large`, `read_failed`, `no_scanner_configured`, ... */
  readonly reason: string;

  constructor(reason: string, options?: { readonly cause?: unknown }) {
    super(`The scan did not reach a verdict (${reason}).`, options);
    this.name = 'ScanFailedError';
    this.reason = reason;
  }
}

export abstract class VirusScanner {
  /** Names the engine in logs, so a run can be traced to the adapter that produced it. */
  abstract readonly engine: string;
  /** Resolves with a verdict, or rejects with {@link ScanFailedError}. Never resolves "clean" by default. */
  abstract scan(input: ScanInput): Promise<ScanVerdict>;
}
