/**
 * The virus scanner of an installation (RULINGS §15), for the API, which scans as an upload is
 * confirmed, and the worker, which scans again what an outage left waiting. Both must agree.
 */
import { z } from 'zod';

/**
 * The largest file ClamAV can scan (about 2 GB). Its `StreamMaxLength`, `MaxFileSize` and
 * `MaxScanSize` are set to this (`infra/helm/pm-platform/files/clamav`), and no upload limit may be
 * above it.
 */
export const CLAMAV_MAX_SCAN_BYTES = 2_097_152_000;

const SCANNER_ENGINES = ['local-signature', 'none', 'clamav'] as const;
export type ScannerEngine = (typeof SCANNER_ENGINES)[number];

const integer = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

const optionalHost = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

export const scannerEnvShape = {
  /**
   * `clamav` asks the ClamAV container, and production accepts nothing else. `local-signature`
   * recognises only the EICAR test string and calls everything else clean: it is not an antivirus,
   * so it is never the default outside the `local` profile. `none` fails every scan, so no upload is
   * ever served. Unset means `local-signature` in the `local` profile, `none` elsewhere.
   */
  ATTACHMENT_SCANNER: z.enum(SCANNER_ENGINES).optional(),
  /** Scan runs per attachment before it stays `scan_failed` for a person to look at. */
  ATTACHMENT_SCAN_MAX_ATTEMPTS: integer(1, 10).default(3),
  CLAMAV_HOST: optionalHost,
  CLAMAV_PORT: integer(1, 65535).default(3310),
  CLAMAV_CONNECT_TIMEOUT_MS: integer(100, 60_000).default(5_000),
  /** The longest clamd may take nothing in while a file is sent. */
  CLAMAV_IDLE_TIMEOUT_MS: integer(1_000, 600_000).default(60_000),
  /** One whole scan. A shorter limit applies to a small file, so it never outlasts its lease. */
  CLAMAV_SCAN_TIMEOUT_MS: integer(10_000, 1_800_000).default(600_000),
  /** What clamd is configured to take; lower it only together with clamd. */
  CLAMAV_MAX_SCAN_BYTES: integer(1, CLAMAV_MAX_SCAN_BYTES).default(CLAMAV_MAX_SCAN_BYTES),
};

type ScannerEnv = z.infer<z.ZodObject<typeof scannerEnvShape>>;

export interface ScanConfig {
  readonly engine: ScannerEngine;
  readonly maxAttempts: number;
  /** Set exactly when the engine is `clamav`. */
  readonly clamav: {
    readonly host: string;
    readonly port: number;
    readonly connectTimeoutMs: number;
    readonly idleTimeoutMs: number;
    readonly scanTimeoutMs: number;
    readonly maxScanBytes: number;
  } | null;
}

/** The scanner in force: explicit, else the signature scanner for `local` only. Fail closed. */
export function effectiveScanner(env: ScannerEnv, profile: string): ScannerEngine {
  return env.ATTACHMENT_SCANNER ?? (profile === 'local' ? 'local-signature' : 'none');
}

export function checkScannerEnv(
  env: ScannerEnv & { readonly ATTACHMENT_MAX_SIZE_BYTES: number },
  profile: string,
  context: z.core.$RefinementCtx,
): void {
  const refuse = (variable: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [variable], message });
  };
  const engine = effectiveScanner(env, profile);
  if (profile === 'production' && engine !== 'clamav') {
    refuse(
      'ATTACHMENT_SCANNER',
      engine === 'local-signature'
        ? 'must not be "local-signature" in production: it only recognises a test string and is not an antivirus'
        : 'must be "clamav" in production: no file is served before a virus scan',
    );
  }
  if (engine !== 'clamav') {
    return;
  }
  if (env.CLAMAV_HOST === undefined) {
    refuse('CLAMAV_HOST', 'is required with ATTACHMENT_SCANNER=clamav');
  }
  if (env.ATTACHMENT_MAX_SIZE_BYTES > env.CLAMAV_MAX_SCAN_BYTES) {
    refuse(
      'ATTACHMENT_MAX_SIZE_BYTES',
      `must be at most ${String(env.CLAMAV_MAX_SCAN_BYTES)}, the largest file the virus scanner takes`,
    );
  }
}

export function toScanConfig(env: ScannerEnv, profile: string): ScanConfig {
  const engine = effectiveScanner(env, profile);
  return {
    engine,
    maxAttempts: env.ATTACHMENT_SCAN_MAX_ATTEMPTS,
    clamav:
      engine === 'clamav' && env.CLAMAV_HOST !== undefined
        ? {
            host: env.CLAMAV_HOST,
            port: env.CLAMAV_PORT,
            connectTimeoutMs: env.CLAMAV_CONNECT_TIMEOUT_MS,
            idleTimeoutMs: env.CLAMAV_IDLE_TIMEOUT_MS,
            scanTimeoutMs: env.CLAMAV_SCAN_TIMEOUT_MS,
            maxScanBytes: env.CLAMAV_MAX_SCAN_BYTES,
          }
        : null,
  };
}
