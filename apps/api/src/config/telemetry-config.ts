import { z } from 'zod';

/**
 * Telemetry settings (ADR-0018 O3). Kept apart from `app-config.ts`, which composes them:
 * the shape goes into the environment schema, `checkTelemetryEnv` adds the profile rules and
 * `toTelemetryConfig` builds the typed block handed to the rest of the application.
 */

export const TELEMETRY_MODES = ['off', 'otlp', 'console'] as const;
export type TelemetryMode = (typeof TELEMETRY_MODES)[number];

export const OTLP_PROTOCOLS = ['http/protobuf', 'http/json'] as const;
export type OtlpProtocol = (typeof OTLP_PROTOCOLS)[number];

type Profile = 'local' | 'demo' | 'production';

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const integerVariable = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

/**
 * `key=value,key2=value2`. The value is a credential (OTLP authentication), so no message
 * here echoes any part of the input.
 */
const otlpHeaders = z.string().transform((raw, context): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const separator = pair.indexOf('=');
    const name = separator === -1 ? '' : pair.slice(0, separator).trim();
    const value = separator === -1 ? '' : pair.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || value === '') {
      context.addIssue({
        code: 'custom',
        message: 'must be a comma-separated list of name=value pairs (the value is not shown)',
      });
      return z.NEVER;
    }
    headers[name] = value;
  }
  return headers;
});

export const telemetryEnvShape = {
  TELEMETRY_MODE: z.preprocess(blankToUndefined, z.enum(TELEMETRY_MODES).optional()),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.preprocess(
    blankToUndefined,
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  OTEL_EXPORTER_OTLP_PROTOCOL: z.enum(OTLP_PROTOCOLS).default('http/protobuf'),
  /** Treated as a secret: never logged, never echoed in a validation message. */
  OTEL_EXPORTER_OTLP_HEADERS: z.preprocess(blankToUndefined, otlpHeaders.optional()),
  TELEMETRY_TRACE_SAMPLE_RATIO: z.preprocess(
    (value) => (blankToUndefined(value) === undefined ? undefined : value),
    z.coerce.number().min(0).max(1).optional(),
  ),
  TELEMETRY_METRIC_INTERVAL_MS: integerVariable(5_000, 300_000).default(30_000),
};

type TelemetryEnv = z.infer<z.ZodObject<typeof telemetryEnvShape>>;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Adds the profile rules: required in production, endpoint needed for `otlp`, HTTPS in production. */
export function checkTelemetryEnv(
  env: TelemetryEnv,
  profile: Profile,
  context: z.core.$RefinementCtx,
): void {
  if (profile === 'production' && env.TELEMETRY_MODE === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['TELEMETRY_MODE'],
      message:
        'must be set explicitly in the production profile (otlp with an endpoint, or off on purpose); there is no default',
    });
  }
  if (profile === 'production' && env.TELEMETRY_MODE === 'console') {
    context.addIssue({
      code: 'custom',
      path: ['TELEMETRY_MODE'],
      message: 'must be otlp or off in the production profile (console is for debugging only)',
    });
  }
  if (env.TELEMETRY_MODE === 'otlp' && env.OTEL_EXPORTER_OTLP_ENDPOINT === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['OTEL_EXPORTER_OTLP_ENDPOINT'],
      message: 'is required when TELEMETRY_MODE is otlp',
    });
  }
  // An unreadable endpoint is already reported by the schema under its variable name.
  if (
    profile === 'production' &&
    env.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined &&
    URL.canParse(env.OTEL_EXPORTER_OTLP_ENDPOINT) &&
    env.TELEMETRY_MODE !== 'off'
  ) {
    const url = new URL(env.OTEL_EXPORTER_OTLP_ENDPOINT);
    if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) {
      context.addIssue({
        code: 'custom',
        path: ['OTEL_EXPORTER_OTLP_ENDPOINT'],
        message:
          'must use https in the production profile unless the host is localhost (a sidecar)',
      });
    }
  }
}

export interface TelemetryConfig {
  readonly mode: TelemetryMode;
  readonly endpoint: string | undefined;
  readonly protocol: OtlpProtocol;
  /** Credentials for a remote collector. A secret: never log this object's `headers`. */
  readonly headers: Readonly<Record<string, string>>;
  /** Head sampling ratio for root spans, 0 to 1 (ADR-0018 O4). */
  readonly traceSampleRatio: number;
  readonly metricIntervalMs: number;
}

/**
 * Mode: an explicit value wins. Unset means `off`, except in `demo`, where setting the
 * endpoint turns telemetry on (ADR-0018 O3). Sampling default: 1 in `local` and `demo`, 0.1 in production.
 */
export function toTelemetryConfig(env: TelemetryEnv, profile: Profile): TelemetryConfig {
  const mode =
    env.TELEMETRY_MODE ??
    (profile === 'demo' && env.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined ? 'otlp' : 'off');
  return {
    mode,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    protocol: env.OTEL_EXPORTER_OTLP_PROTOCOL,
    headers: env.OTEL_EXPORTER_OTLP_HEADERS ?? {},
    traceSampleRatio: env.TELEMETRY_TRACE_SAMPLE_RATIO ?? (profile === 'production' ? 0.1 : 1),
    metricIntervalMs: env.TELEMETRY_METRIC_INTERVAL_MS,
  };
}
