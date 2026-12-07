import { z } from 'zod';
import { DEVELOPMENT_ROOT_KEY_BYTES } from '../platform/crypto/development-key-port.js';

/**
 * Key-management settings (ADR-0012 "Key management"). Kept apart from `app-config.ts`, which
 * composes them, like the telemetry settings: the shape goes into the environment schema,
 * `checkCryptoEnv` adds the profile rules and `toCryptoConfig` builds the typed block.
 *
 * Only the `development` provider exists today. A managed adapter (AWS KMS first) adds its own
 * value to `KEY_PROVIDERS` and its own settings here. Unset means no provider: the crypto module
 * loads, and every key operation fails with `PROVIDER_NOT_CONFIGURED` instead of guessing.
 */

export const KEY_PROVIDERS = ['development'] as const;
export type KeyProviderName = (typeof KEY_PROVIDERS)[number];

type Profile = 'local' | 'demo' | 'production';

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * Base64 of exactly 32 bytes. The value is a secret: no message below echoes any part of it.
 * Node's base64 decoder is lenient, so the check re-encodes and compares.
 */
const rootKeyVariable = z.string().transform((raw, context): Uint8Array => {
  const bytes = Buffer.from(raw.trim(), 'base64');
  if (bytes.length !== DEVELOPMENT_ROOT_KEY_BYTES || bytes.toString('base64') !== raw.trim()) {
    context.addIssue({
      code: 'custom',
      message: `must be the standard base64 encoding of exactly ${String(DEVELOPMENT_ROOT_KEY_BYTES)} random bytes (the value is not shown)`,
    });
    return z.NEVER;
  }
  return new Uint8Array(bytes);
});

export const cryptoEnvShape = {
  CRYPTO_KEY_PROVIDER: z.preprocess(blankToUndefined, z.enum(KEY_PROVIDERS).optional()),
  /** The development provider's root key. A secret: never logged, never echoed. Generate with `openssl rand -base64 32`. */
  CRYPTO_DEV_ROOT_KEY: z.preprocess(blankToUndefined, rootKeyVariable.optional()),
};

type CryptoEnv = z.infer<z.ZodObject<typeof cryptoEnvShape>>;

/** The development provider is for local runs and the demo. The production profile refuses it. */
export function checkCryptoEnv(
  env: CryptoEnv,
  profile: Profile,
  context: z.core.$RefinementCtx,
): void {
  if (env.CRYPTO_KEY_PROVIDER === 'development') {
    if (profile === 'production') {
      context.addIssue({
        code: 'custom',
        path: ['CRYPTO_KEY_PROVIDER'],
        message:
          'must not be "development" in the production profile: it derives every key from one environment variable. Use a managed key adapter (ADR-0012)',
      });
    }
    if (env.CRYPTO_DEV_ROOT_KEY === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['CRYPTO_DEV_ROOT_KEY'],
        message: 'is required when CRYPTO_KEY_PROVIDER is "development"',
      });
    }
  } else if (env.CRYPTO_DEV_ROOT_KEY !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['CRYPTO_DEV_ROOT_KEY'],
      message: 'is set but CRYPTO_KEY_PROVIDER is not "development"; unset one of them',
    });
  }
}

export interface CryptoConfig {
  /** Null when no provider is configured. */
  readonly provider: KeyProviderName | null;
  /** The development provider's root key. A secret: never log this object. */
  readonly developmentRootKey: Uint8Array | null;
}

export function toCryptoConfig(env: CryptoEnv): CryptoConfig {
  return {
    provider: env.CRYPTO_KEY_PROVIDER ?? null,
    developmentRootKey: env.CRYPTO_DEV_ROOT_KEY ?? null,
  };
}
