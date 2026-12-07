import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Every environment variable the API reads. This schema is the single source
 * of truth: docs/development.md documents the same table.
 */
/**
 * Integer environment variable. An empty value is invalid rather than silently
 * becoming 0, so a blank template entry fails at startup instead of changing behaviour.
 */
const integerVariable = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: integerVariable(1, 65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  APP_VERSION: z.string().min(1).default('0.0.0-dev'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: integerVariable(1, 100).default(10),
  DATABASE_CONNECT_TIMEOUT_MS: integerVariable(100, 60_000).default(5_000),
  DATABASE_STATEMENT_TIMEOUT_MS: integerVariable(100, 300_000).default(10_000),
  TRUST_PROXY_HOPS: integerVariable(0, 2).default(0),
  READINESS_TIMEOUT_MS: integerVariable(100, 30_000).default(2_000),
});

/** Credentials shipped in infra/docker for local development; they must never reach production. */
const DEV_DEFAULT_PASSWORDS = new Set(['pm_app_dev', 'pm_migrator_dev', 'postgres_dev']);
const MIGRATION_OWNER_ROLE = 'pm_migrator';

/**
 * Production guard: the runtime must connect as the restricted application
 * role with a real password. Messages name the rule, never the value, so a bad
 * URL cannot leak into logs. Hosts such as localhost stay allowed (sidecar DB proxies).
 */
export const envSchema = baseEnvSchema.superRefine((env, context) => {
  if (env.NODE_ENV !== 'production') {
    return;
  }
  const url = new URL(env.DATABASE_URL);
  if (decodeURIComponent(url.username) === MIGRATION_OWNER_ROLE) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_URL'],
      message: 'must not use the migration owner role in production; connect as the runtime role',
    });
  }
  if (DEV_DEFAULT_PASSWORDS.has(decodeURIComponent(url.password))) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_URL'],
      message: 'must not use a local-development default password in production',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

/** Typed, immutable configuration handed to the rest of the application. */
export interface AppConfig {
  readonly serviceName: 'api';
  readonly version: string;
  readonly nodeEnv: Env['NODE_ENV'];
  readonly isProduction: boolean;
  readonly logLevel: Env['LOG_LEVEL'];
  readonly server: { readonly host: string; readonly port: number };
  /** Swagger UI is served outside production only. */
  readonly swaggerUiEnabled: boolean;
  /**
   * Reverse proxies between the internet and this process whose `X-Forwarded-For`
   * entries are trusted: 0 (none, the default) or 1 behind the ALB. Trusting more
   * hops than exist lets a client spoof its address.
   */
  readonly trustProxyHops: number;
  /** Upper bound for the readiness probe's dependency checks. */
  readonly readinessTimeoutMs: number;
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
    readonly connectTimeoutMs: number;
    readonly statementTimeoutMs: number;
  };
}

export function toAppConfig(env: Env): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  return {
    serviceName: 'api',
    version: env.APP_VERSION,
    nodeEnv: env.NODE_ENV,
    isProduction,
    logLevel: env.LOG_LEVEL,
    server: { host: env.HOST, port: env.PORT },
    swaggerUiEnabled: !isProduction,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    readinessTimeoutMs: env.READINESS_TIMEOUT_MS,
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
  };
}
