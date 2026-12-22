/**
 * Configuration of the key-store guard (ADR-0019 D5.2). It is its own process with its own, narrow
 * settings: the backup token and the mail relay, and no database, person key or session key.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { registerSensitiveEnvironment } from '../redaction/registered-values.js';

const blankToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optional = z.preprocess(blankToUndefined, z.string().trim().optional());
const required = z.string().trim().min(1);
const integer = (min: number, max: number, fallback: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().int().min(min).max(max).default(fallback));

const shape = z
  .object({
    KEY_STORE_URL: z.url({ protocol: /^https$/ }),
    KEY_STORE_CA_FILE: required,
    KEY_STORE_BACKUP_TOKEN_FILE: required,
    KEY_BACKUP_DIR: required,
    KEY_BACKUP_INTERVAL_HOURS: integer(1, 24, 24),
    KEY_BACKUP_MAX_AGE_HOURS: integer(2, 168, 26),
    KEY_BACKUP_KEEP_DAYS: integer(7, 3650, 180),
    // The health checks allow ten minutes without a round.
    KEY_GUARD_CHECK_SECONDS: integer(10, 300, 60),
    KEY_ALERT_REPEAT_MINUTES: integer(5, 1440, 60),
    /** Comma-separated: the people who hold unseal shares. */
    KEY_ALERT_RECIPIENTS: z
      .string()
      .transform((raw) => raw.split(',').map((part) => part.trim()))
      .pipe(z.array(z.email()).min(1)),
    SMTP_HOST: required,
    SMTP_PORT: integer(1, 65535, 587),
    SMTP_SECURE: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')),
    SMTP_FROM: z.email(),
    SMTP_USERNAME: optional,
    SMTP_PASSWORD: optional,
  })
  .refine((env) => (env.SMTP_USERNAME === undefined) === (env.SMTP_PASSWORD === undefined), {
    path: ['SMTP_PASSWORD'],
    error: 'SMTP_USERNAME and SMTP_PASSWORD go together',
  })
  .refine((env) => env.KEY_BACKUP_MAX_AGE_HOURS > env.KEY_BACKUP_INTERVAL_HOURS, {
    path: ['KEY_BACKUP_MAX_AGE_HOURS'],
    error: 'must be longer than KEY_BACKUP_INTERVAL_HOURS, or every backup is late',
  });

export interface KeyGuardConfig {
  readonly store: { readonly url: string; readonly ca: string; readonly tokenFile: string };
  readonly backup: {
    readonly directory: string;
    readonly intervalHours: number;
    readonly maxAgeHours: number;
    readonly keepDays: number;
  };
  readonly checkSeconds: number;
  readonly alerts: { readonly recipients: readonly string[]; readonly repeatMinutes: number };
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly from: string;
    readonly auth: { readonly user: string; readonly pass: string } | null;
  };
}

/**
 * Reads a configured file. The error names the variable, never the path it holds, so it is thrown
 * outside the `catch`: the original error's message and `path` hold the value and must not travel.
 */
function readConfiguredFile(variable: string, file: string): string {
  let code: string;
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    code = (error as NodeJS.ErrnoException).code ?? 'unknown';
  }
  throw new Error(`Invalid configuration. ${variable}: the file cannot be read (${code})`);
}

/** Messages name the variable and the rule, never the value. */
export function loadKeyGuardConfig(
  environment: Readonly<Record<string, string | undefined>>,
): KeyGuardConfig {
  registerSensitiveEnvironment(environment);
  const parsed = shape.safeParse(environment);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  const env = parsed.data;
  return {
    store: {
      url: env.KEY_STORE_URL,
      ca: readConfiguredFile('KEY_STORE_CA_FILE', env.KEY_STORE_CA_FILE),
      tokenFile: env.KEY_STORE_BACKUP_TOKEN_FILE,
    },
    backup: {
      directory: env.KEY_BACKUP_DIR,
      intervalHours: env.KEY_BACKUP_INTERVAL_HOURS,
      maxAgeHours: env.KEY_BACKUP_MAX_AGE_HOURS,
      keepDays: env.KEY_BACKUP_KEEP_DAYS,
    },
    checkSeconds: env.KEY_GUARD_CHECK_SECONDS,
    alerts: { recipients: env.KEY_ALERT_RECIPIENTS, repeatMinutes: env.KEY_ALERT_REPEAT_MINUTES },
    smtp: {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE === 'true',
      from: env.SMTP_FROM,
      auth:
        env.SMTP_USERNAME === undefined || env.SMTP_PASSWORD === undefined
          ? null
          : { user: env.SMTP_USERNAME, pass: env.SMTP_PASSWORD },
    },
  };
}
