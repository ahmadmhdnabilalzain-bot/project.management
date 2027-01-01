import { authTestEnvironment } from './auth-test-environment.js';
import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './index.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const base = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
  NODE_ENV: 'test',
} as const;
const storage = {
  ...TEST_SCANNER,
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  ...authTestEnvironment,
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};

describe('storage and attachment configuration', () => {
  it('leaves storage unconfigured when no variable is set', () => {
    const config = loadConfig(base);

    expect(config.objectStorage).toBeNull();
    expect(config.deploymentProfile).toBe('local');
    expect(config.attachments).toMatchObject({ urlTtlSeconds: 300, maxSizeBytes: 104_857_600 });
    expect(config.attachments.allowedContentTypes).toContain('application/pdf');
    expect(config.attachments.allowedContentTypes).not.toContain('text/html');
  });

  it('builds a storage config for any S3-compatible endpoint', () => {
    const config = loadConfig({
      ...base,
      ...storage,
      S3_ENDPOINT: 'http://localhost:9000',
      S3_REGION: 'us-east-1',
      S3_FORCE_PATH_STYLE: 'true',
    });

    expect(config.objectStorage).toEqual({
      endpoint: 'http://localhost:9000',
      region: 'us-east-1',
      bucket: 'pm-files',
      forcePathStyle: true,
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-value',
      upload: { accessKeyId: 'upload-key-id', secretAccessKey: 'upload-secret-value' },
    });
  });

  it('rejects a half-configured bucket and names every missing variable', () => {
    const attempt = () => loadConfig({ ...base, S3_BUCKET: 'pm-files' });

    expect(attempt).toThrow(ConfigValidationError);
    expect(attempt).toThrow(/S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/);
  });

  it.each(['demo', 'production'] as const)(
    'refuses to start in the %s profile without storage, naming every variable',
    (profile) => {
      const attempt = () => loadConfig({ ...base, DEPLOYMENT_PROFILE: profile });

      expect(attempt).toThrow(/S3_BUCKET[\s\S]*S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/);
    },
  );

  it('refuses NODE_ENV=production without storage, and without an explicit profile', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      ...TEST_INSTALLATION,
      TELEMETRY_MODE: 'off',
    } as const;

    expect(() => loadConfig({ ...production, DEPLOYMENT_PROFILE: 'production' })).toThrow(
      /S3_BUCKET/,
    );
    // There is no default profile in production: an unset one stops startup (it never picks one).
    expect(() => loadConfig({ ...production, ...storage })).toThrow(
      /DEPLOYMENT_PROFILE: must be set explicitly/,
    );
    expect(
      loadConfig({ ...production, ...storage, DEPLOYMENT_PROFILE: 'production' }).deploymentProfile,
    ).toBe('production');
  });

  it('fails closed: with no NODE_ENV and no profile it behaves as production', () => {
    const unset = { DATABASE_URL: base.DATABASE_URL, TELEMETRY_MODE: 'off' };

    expect(() => loadConfig(unset)).toThrow(/S3_BUCKET/);
    expect(loadConfig({ ...unset, ...storage, ...TEST_INSTALLATION }).deploymentProfile).toBe(
      'production',
    );
  });

  it('defaults to the local profile only under NODE_ENV=test', () => {
    expect(loadConfig(base).deploymentProfile).toBe('local');
    expect(() => loadConfig({ ...base, NODE_ENV: 'development' })).toThrow(/S3_BUCKET/);
  });

  it('refuses the retired staging profile at startup', () => {
    expect(() => loadConfig({ ...base, ...storage, DEPLOYMENT_PROFILE: 'staging' })).toThrow(
      /DEPLOYMENT_PROFILE/,
    );
  });

  it('starts in the local profile without storage', () => {
    expect(loadConfig({ ...base, DEPLOYMENT_PROFILE: 'local' }).objectStorage).toBeNull();
  });

  it('refuses the local profile in production', () => {
    expect(() =>
      loadConfig({
        ...base,
        ...storage,
        NODE_ENV: 'production',
        ...TEST_INSTALLATION,
        DEPLOYMENT_PROFILE: 'local',
      }),
    ).toThrow(/DEPLOYMENT_PROFILE: must not be "local"/);
  });

  it('refuses the local-development storage secret in production without echoing it', () => {
    const attempt = () =>
      loadConfig({
        ...base,
        ...storage,
        NODE_ENV: 'production',
        ...TEST_INSTALLATION,
        S3_SECRET_ACCESS_KEY: 'minio_dev_password',
      });

    expect(attempt).toThrow(/S3_SECRET_ACCESS_KEY: must not use a local-development default/);
    expect(attempt).not.toThrow(/minio_dev_password/);
  });

  it.each(['301', '5', 'abc', ''])(
    'rejects ATTACHMENT_URL_TTL_SECONDS=%j (five minutes at most)',
    (value) => {
      expect(() => loadConfig({ ...base, ATTACHMENT_URL_TTL_SECONDS: value })).toThrow(
        /ATTACHMENT_URL_TTL_SECONDS/,
      );
    },
  );

  it('parses the content-type allow-list, trimming and lower-casing it', () => {
    const config = loadConfig({
      ...base,
      ATTACHMENT_ALLOWED_CONTENT_TYPES: ' Application/PDF , image/png,',
    });

    expect(config.attachments.allowedContentTypes).toEqual(['application/pdf', 'image/png']);
  });

  it('rejects an empty allow-list', () => {
    expect(() => loadConfig({ ...base, ATTACHMENT_ALLOWED_CONTENT_TYPES: ' , ' })).toThrow(
      /ATTACHMENT_ALLOWED_CONTENT_TYPES/,
    );
  });

  describe('malware scanner selection (fail closed)', () => {
    const scannerOf = (environment: Record<string, string>) =>
      loadConfig({ ...base, ...environment }).attachments.scan.engine;

    it('defaults to the signature scanner only in the local profile', () => {
      expect(scannerOf({ DEPLOYMENT_PROFILE: 'local' })).toBe('local-signature');
      expect(scannerOf({})).toBe('local-signature'); // NODE_ENV=test is the local profile
    });

    const unset = () => {
      const { ATTACHMENT_SCANNER: _scanner, ...rest } = storage;
      return { ...rest, ...TEST_INSTALLATION, TELEMETRY_MODE: 'off' };
    };

    it('defaults to no scanner (every upload stays unserved) in the demo profile', () => {
      expect(scannerOf({ ...unset(), DEPLOYMENT_PROFILE: 'demo' })).toBe('none');
    });

    it('does not start in production without a scanner being named', () => {
      expect(() => scannerOf({ ...unset(), DEPLOYMENT_PROFILE: 'production' })).toThrow(
        /ATTACHMENT_SCANNER: must be "clamav"/,
      );
    });

    it('lets the demo profile opt in to the signature scanner explicitly', () => {
      expect(
        scannerOf({
          ...storage,
          DEPLOYMENT_PROFILE: 'demo',
          ATTACHMENT_SCANNER: 'local-signature',
        }),
      ).toBe('local-signature');
    });

    it('refuses the signature scanner in production, explicit or not', () => {
      const attempt = () =>
        loadConfig({
          ...base,
          ...storage,
          NODE_ENV: 'production',
          DEPLOYMENT_PROFILE: 'production',
          ...TEST_SCANNER,
          ATTACHMENT_SCANNER: 'local-signature',
        });

      expect(attempt).toThrow(/ATTACHMENT_SCANNER: must not be "local-signature" in production/);
    });

    it('refuses the signature scanner when NODE_ENV=production names no profile', () => {
      expect(() =>
        loadConfig({
          ...base,
          ...storage,
          NODE_ENV: 'production',
          ATTACHMENT_SCANNER: 'local-signature',
        }),
      ).toThrow(/ATTACHMENT_SCANNER: must not be "local-signature" in production/);
    });

    it('refuses an unknown profile rather than guessing a lenient one', () => {
      expect(() =>
        loadConfig({
          ...base,
          ...storage,
          DEPLOYMENT_PROFILE: 'staging',
          ATTACHMENT_SCANNER: 'local-signature',
        }),
      ).toThrow(/DEPLOYMENT_PROFILE/);
    });

    it('rejects an unknown scanner name', () => {
      expect(() => loadConfig({ ...base, ATTACHMENT_SCANNER: 'sophos' })).toThrow(
        /ATTACHMENT_SCANNER/,
      );
    });

    it('needs the address of the scanner with clamav', () => {
      expect(() => loadConfig({ ...base, ATTACHMENT_SCANNER: 'clamav' })).toThrow(/CLAMAV_HOST/);
    });

    it('refuses an upload limit above what the scanner takes', () => {
      const environment = { ...base, ...storage, ATTACHMENT_MAX_SIZE_BYTES: '2000000000' };

      expect(loadConfig(environment).attachments.scan.clamav?.maxScanBytes).toBe(2_097_152_000);
      expect(() => loadConfig({ ...environment, CLAMAV_MAX_SCAN_BYTES: '1000000000' })).toThrow(
        /ATTACHMENT_MAX_SIZE_BYTES: .*virus scanner/,
      );
      expect(() =>
        loadConfig({ ...base, ...storage, ATTACHMENT_MAX_SIZE_BYTES: '5368709120' }),
      ).toThrow(/ATTACHMENT_MAX_SIZE_BYTES/);
    });
  });

  describe('scan settings', () => {
    it('applies the documented defaults', () => {
      expect(loadConfig(base).attachments).toMatchObject({
        scan: { maxAttempts: 3 },
      });
    });

    it.each([
      ['ATTACHMENT_SCAN_MAX_ATTEMPTS', '0'],
      ['ATTACHMENT_SCAN_MAX_ATTEMPTS', '11'],
    ])('rejects %s=%j', (variable, value) => {
      expect(() => loadConfig({ ...base, [variable]: value })).toThrow(new RegExp(variable));
    });

    // One limit: a file the API accepts is a file the bound scanner can judge.
    it('refuses to start when uploads may be larger than the signature scanner reads', () => {
      expect(() => loadConfig({ ...base, ATTACHMENT_MAX_SIZE_BYTES: '104857601' })).toThrow(
        /ATTACHMENT_MAX_SIZE_BYTES: .*local-signature/,
      );
      expect(() => loadConfig({ ...base, ATTACHMENT_MAX_SIZE_BYTES: '104857600' })).not.toThrow();
    });
  });
});
