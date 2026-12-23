import { z } from 'zod';

/**
 * The key store (OpenBao, the Vault Transit API; ADR-0012 Amendment 1). Sessions and person data
 * use one store with separate keys and separate tokens. Tokens come from mounted files only:
 * there is deliberately no variable that holds one.
 */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalText = z.preprocess(blankToUndefined, z.string().trim().optional());

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_TIMEOUT_MS = 10_000;

export const keyStoreEnvShape = {
  KEY_STORE_URL: z.preprocess(blankToUndefined, z.url().optional()),
  /** PEM file of the certificate authority of the store's certificate, when it is not a public one. */
  KEY_STORE_CA_FILE: optionalText,
  KEY_STORE_MOUNT: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'must be a mount name such as "transit"')
      .default('transit'),
  ),
  KEY_STORE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_TIMEOUT_MS)
    .default(DEFAULT_TIMEOUT_MS),
  SESSION_KEY_STORE_TOKEN_FILE: optionalText,
  DATA_KEY_STORE_TOKEN_FILE: optionalText,
};

type KeyStoreEnv = z.infer<z.ZodObject<typeof keyStoreEnvShape>>;

interface KeyStoreUse {
  readonly SESSION_KEY_PROVIDER: string;
  readonly CRYPTO_KEY_PROVIDER?: string | undefined;
}

export function checkKeyStoreEnv(
  env: KeyStoreEnv & KeyStoreUse,
  profile: 'local' | 'demo' | 'production',
  context: z.core.$RefinementCtx,
): void {
  const issue = (path: keyof KeyStoreEnv, message: string): void => {
    context.addIssue({ code: 'custom', path: [path], message });
  };
  const users = [
    [env.SESSION_KEY_PROVIDER === 'managed', 'SESSION_KEY_STORE_TOKEN_FILE'],
    [env.CRYPTO_KEY_PROVIDER === 'transit', 'DATA_KEY_STORE_TOKEN_FILE'],
  ] as const;
  for (const [used, variable] of users) {
    if (used && env[variable] === undefined) {
      issue(variable, 'is required by the key provider that uses the key store');
    }
  }
  if (users.some(([used]) => used) && env.KEY_STORE_URL === undefined) {
    issue('KEY_STORE_URL', 'is required by the key provider that uses the key store');
  }
  if (env.KEY_STORE_URL !== undefined && URL.canParse(env.KEY_STORE_URL)) {
    const url = new URL(env.KEY_STORE_URL);
    if (url.origin !== env.KEY_STORE_URL.replace(/\/$/, '')) {
      issue('KEY_STORE_URL', 'must be an origin only: scheme, host and port');
    }
    if (url.protocol !== 'https:' && profile !== 'local') {
      issue('KEY_STORE_URL', 'must use https outside the local profile');
    }
  }
  if (
    profile === 'production' &&
    env.SESSION_KEY_STORE_TOKEN_FILE !== undefined &&
    env.SESSION_KEY_STORE_TOKEN_FILE === env.DATA_KEY_STORE_TOKEN_FILE
  ) {
    issue(
      'DATA_KEY_STORE_TOKEN_FILE',
      'must not be the session token file: the two have separate access policies',
    );
  }
}

export interface KeyStoreConfig {
  readonly url: string;
  readonly caFile: string | null;
  readonly mount: string;
  readonly timeoutMs: number;
  readonly sessionTokenFile: string | null;
  readonly dataTokenFile: string | null;
}

/** Only what a provider uses: a leftover setting must not make readiness depend on the store. */
export function toKeyStoreConfig(env: KeyStoreEnv & KeyStoreUse): KeyStoreConfig | null {
  const sessionTokenFile =
    env.SESSION_KEY_PROVIDER === 'managed' ? (env.SESSION_KEY_STORE_TOKEN_FILE ?? null) : null;
  const dataTokenFile =
    env.CRYPTO_KEY_PROVIDER === 'transit' ? (env.DATA_KEY_STORE_TOKEN_FILE ?? null) : null;
  if (env.KEY_STORE_URL === undefined || (sessionTokenFile ?? dataTokenFile) === null) {
    return null;
  }
  return {
    url: env.KEY_STORE_URL,
    caFile: env.KEY_STORE_CA_FILE ?? null,
    mount: env.KEY_STORE_MOUNT,
    timeoutMs: env.KEY_STORE_TIMEOUT_MS,
    sessionTokenFile,
    dataTokenFile,
  };
}
