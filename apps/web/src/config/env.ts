import { z } from 'zod';

/**
 * The only module that reads `import.meta.env` (docs/ENGINEERING_STANDARDS.md §3).
 *
 * Everything here ends up in the public browser bundle, so it must never hold a
 * secret. The OIDC client is a public PKCE client: there is no client secret.
 */
export const DEPLOYMENT_PROFILES = ['local', 'demo', 'production'] as const;
export type DeploymentProfile = (typeof DEPLOYMENT_PROFILES)[number];

const envSchema = z.object({
  VITE_OIDC_AUTHORITY: z.url({
    error: 'must be an absolute URL, e.g. https://id.example.com/realms/pm',
  }),
  VITE_OIDC_CLIENT_ID: z.string().min(1, { error: 'must not be empty' }),
  VITE_API_BASE_PATH: z
    .string()
    .regex(/^\/[A-Za-z0-9/_-]*$/, { error: 'must be a path starting with "/", e.g. /api' })
    .transform((path) => path.replace(/\/+$/, '')),
  /**
   * Build-time. `demo` shows the permanent "synthetic data only" banner. Required in a
   * production build: a missing value must fail, never silently become `local` (which
   * would hide the demo banner). Development builds default to `local` below.
   */
  VITE_DEPLOYMENT_PROFILE: z.enum(DEPLOYMENT_PROFILES, {
    error: 'is required and must be one of: local, demo, production',
  }),
});

export interface AppConfig {
  readonly oidcAuthority: string;
  readonly oidcClientId: string;
  /** Path prefix for API calls, without a trailing slash (may be empty). */
  readonly apiBasePath: string;
  readonly deploymentProfile: DeploymentProfile;
}

/** Defaults for the local docker-compose stack. Applied in development builds only. */
const DEVELOPMENT_DEFAULTS = {
  VITE_OIDC_AUTHORITY: 'http://127.0.0.1:8080/realms/pm-dev',
  VITE_OIDC_CLIENT_ID: 'pm-web',
  VITE_API_BASE_PATH: '/api',
  VITE_DEPLOYMENT_PROFILE: 'local',
} as const;

export class ConfigError extends Error {
  readonly code = 'CONFIG_INVALID';

  constructor(
    readonly issues: readonly string[],
    options?: ErrorOptions,
  ) {
    super(
      `Invalid web configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
      options,
    );
    this.name = 'ConfigError';
  }
}

export interface LoadConfigOptions {
  /** When true, missing values fall back to the local dev stack. Never true in a production build. */
  readonly isDevelopment: boolean;
}

/** Parses raw `VITE_*` values; throws a {@link ConfigError} naming every bad key. */
export function loadConfig(
  raw: Readonly<Record<string, unknown>>,
  options: LoadConfigOptions,
): AppConfig {
  const input = options.isDevelopment ? { ...DEVELOPMENT_DEFAULTS, ...definedOnly(raw) } : raw;
  const result = envSchema.safeParse(input);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`),
      { cause: result.error },
    );
  }
  return {
    oidcAuthority: result.data.VITE_OIDC_AUTHORITY,
    oidcClientId: result.data.VITE_OIDC_CLIENT_ID,
    apiBasePath: result.data.VITE_API_BASE_PATH,
    deploymentProfile: result.data.VITE_DEPLOYMENT_PROFILE,
  };
}

/** An empty `VITE_X=` line in a .env file means "unset", not "empty string". */
function definedOnly(raw: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined && value !== ''),
  );
}

/** Loads the config for the running build. Called once at startup; fails fast. */
export function loadRuntimeConfig(): AppConfig {
  return loadConfig(import.meta.env, { isDevelopment: import.meta.env.DEV });
}
