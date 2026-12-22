import { authTestEnvironment } from './auth-test-environment.js';
import { describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './index.js';

const base = { DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm', NODE_ENV: 'test' } as const;
const storage = {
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
    const production = { ...base, NODE_ENV: 'production', TELEMETRY_MODE: 'off' } as const;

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
    expect(loadConfig({ ...unset, ...storage }).deploymentProfile).toBe('production');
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
      loadConfig({ ...base, ...storage, NODE_ENV: 'production', DEPLOYMENT_PROFILE: 'local' }),
    ).toThrow(/DEPLOYMENT_PROFILE: must not be "local"/);
  });

  it('refuses the local-development storage secret in production without echoing it', () => {
    const attempt = () =>
      loadConfig({
        ...base,
        ...storage,
        NODE_ENV: 'production',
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

    it.each(['demo', 'production'])(
      'defaults to no scanner (every upload stays unserved) in the %s profile',
      (profile) => {
        const environment = { ...storage, DEPLOYMENT_PROFILE: profile, TELEMETRY_MODE: 'off' };
        expect(scannerOf(environment)).toBe('none');
      },
    );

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
      expect(() => loadConfig({ ...base, ATTACHMENT_SCANNER: 'clamav' })).toThrow(
        /ATTACHMENT_SCANNER/,
      );
    });
  });

  describe('sweeper and scan settings', () => {
    it('applies the documented defaults', () => {
      expect(loadConfig(base).attachments).toMatchObject({
        pendingMaxAgeSeconds: 86_400,
        sweeper: { databaseUrl: undefined, batchSize: 100 },
        scan: { maxAttempts: 3, maxBytes: 20_971_520 },
      });
    });

    it('reads the sweeper connection and tuning from the environment', () => {
      const config = loadConfig({
        ...base,
        ATTACHMENT_SWEEPER_DATABASE_URL: 'postgres://pm_attachment_sweeper:pw@localhost:5432/pm',
        ATTACHMENT_SWEEPER_BATCH_SIZE: '25',
        ATTACHMENT_PENDING_MAX_AGE_SECONDS: '3600',
        ATTACHMENT_SCAN_MAX_ATTEMPTS: '5',
        ATTACHMENT_SCAN_MAX_BYTES: '1048576',
      }).attachments;

      expect(config).toMatchObject({
        pendingMaxAgeSeconds: 3600,
        sweeper: { batchSize: 25 },
        scan: { maxAttempts: 5, maxBytes: 1_048_576 },
      });
      expect(config.sweeper.databaseUrl).toBe(
        'postgres://pm_attachment_sweeper:pw@localhost:5432/pm',
      );
    });

    it.each([
      ['ATTACHMENT_PENDING_MAX_AGE_SECONDS', '599'],
      ['ATTACHMENT_SWEEPER_BATCH_SIZE', '0'],
      ['ATTACHMENT_SWEEPER_BATCH_SIZE', '1001'],
      ['ATTACHMENT_SCAN_MAX_ATTEMPTS', '0'],
      ['ATTACHMENT_SCAN_MAX_ATTEMPTS', '11'],
      ['ATTACHMENT_SCAN_MAX_BYTES', '0'],
      ['ATTACHMENT_SWEEPER_DATABASE_URL', 'mysql://x'],
    ])('rejects %s=%j', (variable, value) => {
      expect(() => loadConfig({ ...base, [variable]: value })).toThrow(new RegExp(variable));
    });

    const production = {
      ...base,
      ...storage,
      NODE_ENV: 'production',
      DEPLOYMENT_PROFILE: 'production',
      TELEMETRY_MODE: 'off',
    } as const;

    it('refuses the migration owner and the dev password as the sweeper in production, naming the rule only', () => {
      const owner = () =>
        loadConfig({
          ...production,
          ATTACHMENT_SWEEPER_DATABASE_URL: 'postgres://pm_migrator:real@db:5432/pm',
        });
      const devPassword = () =>
        loadConfig({
          ...production,
          ATTACHMENT_SWEEPER_DATABASE_URL:
            'postgres://pm_attachment_sweeper:pm_attachment_sweeper_dev@db:5432/pm',
        });

      expect(owner).toThrow(/ATTACHMENT_SWEEPER_DATABASE_URL: must not use the migration owner/);
      expect(devPassword).toThrow(
        /ATTACHMENT_SWEEPER_DATABASE_URL: must not use a local-development default password/,
      );
      expect(devPassword).not.toThrow(/pm_attachment_sweeper_dev@/);
    });

    it('accepts a real sweeper connection in production', () => {
      expect(() =>
        loadConfig({
          ...production,
          ATTACHMENT_SWEEPER_DATABASE_URL: 'postgres://pm_attachment_sweeper:generated@db:5432/pm',
        }),
      ).not.toThrow();
    });
  });
});
