import { describe, expect, it, vi } from 'vitest';
import { InMemoryObjectStorage } from '../../platform/storage/index.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import { AttachmentsModule } from './attachments.module.js';
import { createVirusScanner } from './scan/create-virus-scanner.js';
import { LocalSignatureScanner } from './scan/local-signature-scanner.js';
import { ScannerNotConfigured } from './scan/scanner-not-configured.js';
import { ScriptedScanner, testConfig } from '../../../test/support/attachments-fixtures.js';

describe('AttachmentsModule startup', () => {
  it('warns that the local scanner is not an antivirus', () => {
    const logger = { warn: vi.fn() };
    const scanner = new LocalSignatureScanner(new InMemoryObjectStorage(), 1024);

    new AttachmentsModule(scanner, logger, new AttachableRecordRegistry()).onModuleInit();

    expect(logger.warn).toHaveBeenCalledWith(
      { engine: 'local-signature' },
      expect.stringContaining('not an antivirus') as unknown,
    );
  });

  it('warns that nothing will be served when no scanner is configured', () => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(
      new ScannerNotConfigured(),
      logger,
      new AttachableRecordRegistry(),
    ).onModuleInit();

    expect(logger.warn).toHaveBeenCalledWith(
      { engine: 'none' },
      expect.stringContaining('No malware scanner') as unknown,
    );
  });

  it('stays quiet for a real engine', () => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(
      new ScriptedScanner(),
      logger,
      new AttachableRecordRegistry(),
    ).onModuleInit();

    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('createVirusScanner', () => {
  const storage = new InMemoryObjectStorage();

  const production = {
    DEPLOYMENT_PROFILE: 'production',
    NODE_ENV: 'production',
    TELEMETRY_MODE: 'off',
    S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
  };

  it.each([undefined, 'none', 'local-signature'])(
    'refuses a production configuration with the scanner %s',
    (engine) => {
      const env = engine === undefined ? production : { ...production, ATTACHMENT_SCANNER: engine };

      expect(() => testConfig(env)).toThrow(/ATTACHMENT_SCANNER/);
    },
  );

  // The configuration refuses this first; the factory must not depend on that.
  it('binds no other scanner in a production profile, whatever the configuration says', () => {
    const demo = testConfig({
      DEPLOYMENT_PROFILE: 'demo',
      NODE_ENV: 'production',
      ATTACHMENT_SCANNER: 'local-signature',
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    });

    expect(() => createVirusScanner({ ...demo, deploymentProfile: 'production' }, storage)).toThrow(
      /needs the ClamAV scanner/,
    );
  });

  it('binds ClamAV in production', () => {
    const config = testConfig({
      ...production,
      ATTACHMENT_SCANNER: 'clamav',
      CLAMAV_HOST: 'clamav',
    });

    expect(createVirusScanner(config, storage).engine).toBe('clamav');
  });

  it('starts the demo profile with the opted-in signature scanner', () => {
    const config = testConfig({
      DEPLOYMENT_PROFILE: 'demo',
      NODE_ENV: 'production',
      ATTACHMENT_SCANNER: 'local-signature',
      S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
      S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    });

    expect(createVirusScanner(config, storage).engine).toBe('local-signature');
  });
});
