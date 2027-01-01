import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { authTestEnvironment } from './auth-test-environment.js';
import { ConfigValidationError, loadConfig } from './load-config.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const ROOT_KEY = randomBytes(32).toString('base64');

const base = {
  DATABASE_URL: 'postgres://pm_app:S3cure-pw@db.internal:5432/pm?sslmode=verify-full',
  DEPLOYMENT_PROFILE: 'local',
} as const;

const productionBase = {
  ...base,
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  ...TEST_INSTALLATION,
  TELEMETRY_MODE: 'off',
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  // The browser-session settings are mandatory outside `local` too (ADR-0011).
  ...authTestEnvironment,
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
} as const;

function issuesOf(environment: Record<string, string | undefined>) {
  try {
    loadConfig(environment);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues;
    }
    throw error;
  }
  return [];
}

describe('key provider configuration', () => {
  it('defaults to no provider', () => {
    expect(loadConfig(base).crypto).toEqual({
      provider: null,
      developmentRootKey: null,
      developmentRetiredRootKeys: [],
      escrowKeyFile: null,
    });
  });

  it('refuses to start in the production profile without an escrow key', () => {
    const issues = issuesOf({ ...productionBase, CRYPTO_ESCROW_KEY_FILE: undefined });

    expect(issues.map((issue) => issue.variable)).toEqual(['CRYPTO_ESCROW_KEY_FILE']);
  });

  it.each(['local', 'demo'])(
    'accepts the development provider with a root key in the %s profile',
    (profile) => {
      const config = loadConfig({
        ...base,
        ...authTestEnvironment,
        DEPLOYMENT_PROFILE: profile,
        S3_REGION: 'auto',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'i',
        S3_SECRET_ACCESS_KEY: 's-fixture',
        S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
        S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
        CRYPTO_KEY_PROVIDER: 'development',
        CRYPTO_DEV_ROOT_KEY: ROOT_KEY,
      });

      expect(config.crypto.provider).toBe('development');
      expect(Buffer.from(config.crypto.developmentRootKey ?? []).toString('base64')).toBe(ROOT_KEY);
    },
  );

  it('refuses to start in the production profile with the development provider', () => {
    const issues = issuesOf({
      ...productionBase,
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: ROOT_KEY,
    });

    expect(issues).toHaveLength(1);
    expect(issues[0]?.variable).toBe('CRYPTO_KEY_PROVIDER');
    expect(issues[0]?.problem).toContain('production profile');
  });

  it('refuses to start in the production profile with no provider', () => {
    const issues = issuesOf({ ...productionBase, CRYPTO_KEY_PROVIDER: undefined });

    expect(issues.map((issue) => issue.variable)).toEqual(['CRYPTO_KEY_PROVIDER']);
    expect(issues[0]?.problem).toContain('production profile');
  });

  it('treats an unset DEPLOYMENT_PROFILE outside tests as production, so the development provider is refused there too', () => {
    const issues = issuesOf({
      DATABASE_URL: base.DATABASE_URL,
      NODE_ENV: 'development',
      ...TEST_SCANNER,
      ...TEST_INSTALLATION,
      ...authTestEnvironment,
      S3_REGION: 'auto',
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'i',
      S3_SECRET_ACCESS_KEY: 's-fixture',
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
      TELEMETRY_MODE: 'off',
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: ROOT_KEY,
    });

    expect(issues.map((issue) => issue.variable)).toEqual(['CRYPTO_KEY_PROVIDER']);
  });

  it('requires a root key for the development provider', () => {
    expect(
      issuesOf({ ...base, CRYPTO_KEY_PROVIDER: 'development' }).map((issue) => issue.variable),
    ).toEqual(['CRYPTO_DEV_ROOT_KEY']);
  });

  it('refuses a root key with no provider, instead of ignoring it', () => {
    expect(
      issuesOf({ ...base, CRYPTO_DEV_ROOT_KEY: ROOT_KEY }).map((issue) => issue.variable),
    ).toEqual(['CRYPTO_DEV_ROOT_KEY']);
  });

  it('refuses an unknown provider', () => {
    expect(
      issuesOf({ ...base, CRYPTO_KEY_PROVIDER: 'aws-kms' }).map((issue) => issue.variable),
    ).toEqual(['CRYPTO_KEY_PROVIDER']);
  });

  it.each([
    ['too short', randomBytes(16).toString('base64')],
    ['too long', randomBytes(33).toString('base64')],
    ['not base64', 'this is not base64 at all!!'],
    ['url-safe alphabet', randomBytes(32).toString('base64url')],
  ])('refuses a root key that is %s, and does not echo it', (_name, value) => {
    const issues = issuesOf({
      ...base,
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: value,
    });

    const keyIssue = issues.find((issue) => issue.variable === 'CRYPTO_DEV_ROOT_KEY');
    expect(keyIssue?.problem).toContain('base64');
    expect(JSON.stringify(issues)).not.toContain(value);
  });

  it('treats blank values as unset', () => {
    expect(
      loadConfig({ ...base, CRYPTO_KEY_PROVIDER: ' ', CRYPTO_DEV_ROOT_KEY: '' }).crypto.provider,
    ).toBeNull();
  });

  describe('retired root keys (rotation)', () => {
    const OLD_1 = randomBytes(32).toString('base64');
    const OLD_2 = randomBytes(32).toString('base64');
    const withProvider = {
      ...base,
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: ROOT_KEY,
    };

    it('reads a comma-separated list, newest first, ignoring blanks', () => {
      const config = loadConfig({
        ...withProvider,
        CRYPTO_DEV_RETIRED_ROOT_KEYS: ` ${OLD_1}, ${OLD_2},`,
      });

      expect(
        config.crypto.developmentRetiredRootKeys.map((key) => Buffer.from(key).toString('base64')),
      ).toEqual([OLD_1, OLD_2]);
    });

    it('refuses any bad entry without echoing it', () => {
      const bad = randomBytes(16).toString('base64');
      const issues = issuesOf({ ...withProvider, CRYPTO_DEV_RETIRED_ROOT_KEYS: `${OLD_1},${bad}` });

      expect(issues.map((issue) => issue.variable)).toEqual(['CRYPTO_DEV_RETIRED_ROOT_KEYS']);
      expect(JSON.stringify(issues)).not.toContain(bad);
      expect(JSON.stringify(issues)).not.toContain(OLD_1);
    });

    it('refuses retired keys without the development provider', () => {
      expect(
        issuesOf({ ...base, CRYPTO_DEV_RETIRED_ROOT_KEYS: OLD_1 }).map((i) => i.variable),
      ).toEqual(['CRYPTO_DEV_RETIRED_ROOT_KEYS']);
    });
  });
});
