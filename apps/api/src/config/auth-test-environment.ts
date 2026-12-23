import { randomBytes } from 'node:crypto';

/**
 * The browser-session and key-store variables (ADR-0011, ADR-0012), for tests that load a non-local
 * configuration, where they are mandatory. Values are fictional; the key is random per run, so no key is committed.
 */
export const authTestEnvironment = {
  PUBLIC_ORIGIN: 'https://app.example.test',
  OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
  OIDC_CLIENT_ID: 'pm-web',
  OIDC_CLIENT_SECRET: 'config-test-only-value',
  SESSION_VALKEY_URL: 'rediss://valkey.example.test:6379',
  // `managed` so production-profile configs validate (the `local` provider is refused there).
  SESSION_KEY_PROVIDER: 'managed',
  // Never contacted: loading a configuration reads neither the store nor the token file.
  KEY_STORE_URL: 'https://key-store.example.test:8200',
  SESSION_KEY_STORE_TOKEN_FILE: '/run/secrets/session-key-token',
  CRYPTO_KEY_PROVIDER: 'transit',
  CRYPTO_ESCROW_KEY_FILE: '/run/secrets/escrow.key',
  DATA_KEY_STORE_TOKEN_FILE: '/run/secrets/data-key-token',
  SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
  AUTH_IP_PEPPER: 'config-test-pepper-of-sixteen-chars',
} as const;
