/**
 * The key provider of the worker, for a job that recomputes keyed seals (chat's chain). Optional:
 * without one the job says so and every other job runs. The worker only unwraps, so it needs no
 * escrow key and no session key.
 */
import type { z } from 'zod';
import {
  checkCryptoEnv,
  type CryptoConfig,
  cryptoEnvShape,
  toCryptoConfig,
} from './crypto-config.js';
import {
  checkKeyStoreEnv,
  type KeyStoreConfig,
  keyStoreEnvShape,
  toKeyStoreConfig,
} from './key-store-config.js';

export const workerKeysEnvShape = { ...cryptoEnvShape, ...keyStoreEnvShape };

type WorkerKeysEnv = z.infer<z.ZodObject<typeof workerKeysEnvShape>>;
type Profile = 'local' | 'demo' | 'production';

export interface WorkerKeysConfig {
  readonly crypto: CryptoConfig;
  readonly keyStore: KeyStoreConfig | null;
}

/** The session key is the API's alone. */
const use = (env: WorkerKeysEnv) => ({ ...env, SESSION_KEY_PROVIDER: 'none' });

export function checkWorkerKeys(
  env: WorkerKeysEnv,
  profile: Profile,
  context: z.core.$RefinementCtx,
): void {
  if (env.CRYPTO_KEY_PROVIDER === undefined) return;
  // The production rules of the API also ask for the escrow key, which only a writer needs.
  if (profile !== 'production') {
    checkCryptoEnv(env, profile, context);
  } else if (env.CRYPTO_KEY_PROVIDER !== 'transit') {
    context.addIssue({
      code: 'custom',
      path: ['CRYPTO_KEY_PROVIDER'],
      message: 'must be "transit" in the production profile, or unset (ADR-0012)',
    });
  }
  checkKeyStoreEnv(use(env), profile, context);
}

export function toWorkerKeys(env: WorkerKeysEnv): WorkerKeysConfig | null {
  return env.CRYPTO_KEY_PROVIDER === undefined
    ? null
    : { crypto: toCryptoConfig(env), keyStore: toKeyStoreConfig(use(env)) };
}
