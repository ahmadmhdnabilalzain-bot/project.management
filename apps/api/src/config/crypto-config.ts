import { z } from 'zod';
import { DEVELOPMENT_ROOT_KEY_BYTES } from '../platform/crypto/development-key-port.js';

/**
 * Key-management settings (ADR-0012 "Key management"). Kept apart from `app-config.ts`, which
 * composes them, like the telemetry settings: the shape goes into the environment schema,
 * `checkCryptoEnv` adds the profile rules and `toCryptoConfig` builds the typed block.
 *
 * `transit` is the managed provider (OpenBao, settings in `key-store-config.ts`); `development` is
 * for local runs and the demo. A later adapter (AWS KMS) adds its own value to `KEY_PROVIDERS`.
 * Unset, outside production, means no provider: the crypto module loads, and every key operation
 * fails with `PROVIDER_NOT_CONFIGURED` instead of guessing.
 */

export const KEY_PROVIDERS = ['development', 'transit'] as const;
export type KeyProviderName = (typeof KEY_PROVIDERS)[number];

type Profile = 'local' | 'demo' | 'production';

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * Base64 of exactly 32 bytes. The value is a secret: no message below echoes any part of it.
 * Node's base64 decoder is lenient, so the check re-encodes and compares.
 */
const decodeRootKey = (raw: string): Uint8Array | null => {
  const bytes = Buffer.from(raw.trim(), 'base64');
  return bytes.length === DEVELOPMENT_ROOT_KEY_BYTES && bytes.toString('base64') === raw.trim()
    ? new Uint8Array(bytes)
    : null;
};
const ROOT_KEY_PROBLEM = `must be the standard base64 encoding of exactly ${String(DEVELOPMENT_ROOT_KEY_BYTES)} random bytes (the value is not shown)`;

const rootKeyVariable = z.string().transform((raw, context): Uint8Array => {
  const key = decodeRootKey(raw);
  if (key === null) {
    context.addIssue({ code: 'custom', message: ROOT_KEY_PROBLEM });
    return z.NEVER;
  }
  return key;
});

/** Comma-separated list of retired root keys, same encoding. Blank entries are dropped. */
const retiredRootKeysVariable = z.string().transform((raw, context): Uint8Array[] => {
  const keys: Uint8Array[] = [];
  for (const entry of raw.split(',').filter((part) => part.trim() !== '')) {
    const key = decodeRootKey(entry);
    if (key === null) {
      context.addIssue({ code: 'custom', message: `every entry ${ROOT_KEY_PROBLEM}` });
      return z.NEVER;
    }
    keys.push(key);
  }
  return keys;
});

export const cryptoEnvShape = {
  CRYPTO_KEY_PROVIDER: z.preprocess(blankToUndefined, z.enum(KEY_PROVIDERS).optional()),
  /** The development provider's root key. A secret: never logged, never echoed. Generate with `openssl rand -base64 32`. */
  CRYPTO_DEV_ROOT_KEY: z.preprocess(blankToUndefined, rootKeyVariable.optional()),
  /**
   * Earlier root keys, kept so data keys wrapped under them still unwrap after a rotation (ADR-0019 D5.3).
   * Secrets, like the root key. Drop an entry only after `PersonDataKeys.rewrap` has moved every key off it.
   */
  CRYPTO_DEV_RETIRED_ROOT_KEYS: z.preprocess(blankToUndefined, retiredRootKeysVariable.optional()),
  /**
   * `escrow.key` from the key ceremony (ADR-0019 D5.2): the public key and the tag key. Every new
   * data key also gets a copy under it. The private half is never on a server.
   */
  CRYPTO_ESCROW_KEY_FILE: z.preprocess(blankToUndefined, z.string().optional()),
};

type CryptoEnv = z.infer<z.ZodObject<typeof cryptoEnvShape>>;

/** The production profile takes the managed provider only. `development` is for local runs and the demo. */
export function checkCryptoEnv(
  env: CryptoEnv,
  profile: Profile,
  context: z.core.$RefinementCtx,
): void {
  if (profile === 'production' && env.CRYPTO_KEY_PROVIDER !== 'transit') {
    context.addIssue({
      code: 'custom',
      path: ['CRYPTO_KEY_PROVIDER'],
      message:
        'must be "transit" in the production profile: unset, no personal data could be encrypted, and "development" derives every key from one environment variable (ADR-0012)',
    });
  }
  if (profile === 'production' && env.CRYPTO_ESCROW_KEY_FILE === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['CRYPTO_ESCROW_KEY_FILE'],
      message:
        'is required in the production profile: without an escrow copy a lost key store loses all personal data (ADR-0019 D5.2)',
    });
  }
  if (env.CRYPTO_KEY_PROVIDER === 'development') {
    if (env.CRYPTO_DEV_ROOT_KEY === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['CRYPTO_DEV_ROOT_KEY'],
        message: 'is required when CRYPTO_KEY_PROVIDER is "development"',
      });
    }
  } else {
    for (const variable of ['CRYPTO_DEV_ROOT_KEY', 'CRYPTO_DEV_RETIRED_ROOT_KEYS'] as const) {
      if (env[variable] !== undefined) {
        context.addIssue({
          code: 'custom',
          path: [variable],
          message: 'is set but CRYPTO_KEY_PROVIDER is not "development"; unset one of them',
        });
      }
    }
  }
}

export interface CryptoConfig {
  /** Null when no provider is configured. */
  readonly provider: KeyProviderName | null;
  /** The development provider's root key. A secret: never log this object. */
  readonly developmentRootKey: Uint8Array | null;
  /** Earlier development root keys, newest first. Empty when none. */
  readonly developmentRetiredRootKeys: readonly Uint8Array[];
  /** Null outside production when the installation has no escrow key. */
  readonly escrowKeyFile: string | null;
}

export function toCryptoConfig(env: CryptoEnv): CryptoConfig {
  return {
    provider: env.CRYPTO_KEY_PROVIDER ?? null,
    developmentRootKey: env.CRYPTO_DEV_ROOT_KEY ?? null,
    developmentRetiredRootKeys: env.CRYPTO_DEV_RETIRED_ROOT_KEYS ?? [],
    escrowKeyFile: env.CRYPTO_ESCROW_KEY_FILE ?? null,
  };
}
