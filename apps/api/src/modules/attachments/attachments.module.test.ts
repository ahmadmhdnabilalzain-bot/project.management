import { describe, expect, it, vi } from 'vitest';
import { InMemoryObjectStorage } from '../../platform/storage/index.js';
import { AttachmentsModule } from './attachments.module.js';
import { LocalSignatureScanner } from './scan/local-signature-scanner.js';
import { ScannerNotConfigured } from './scan/scanner-not-configured.js';
import { ScriptedScanner } from '../../../test/support/attachments-fixtures.js';

describe('AttachmentsModule startup', () => {
  it('warns that the local scanner is not an antivirus', () => {
    const logger = { warn: vi.fn() };
    const scanner = new LocalSignatureScanner(new InMemoryObjectStorage(), 1024);

    new AttachmentsModule(scanner, logger).onModuleInit();

    expect(logger.warn).toHaveBeenCalledWith(
      { engine: 'local-signature' },
      expect.stringContaining('not an antivirus') as unknown,
    );
  });

  it('warns that nothing will be served when no scanner is configured', () => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(new ScannerNotConfigured(), logger).onModuleInit();

    expect(logger.warn).toHaveBeenCalledWith(
      { engine: 'none' },
      expect.stringContaining('No malware scanner') as unknown,
    );
  });

  it('stays quiet for a real engine', () => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(new ScriptedScanner(), logger).onModuleInit();

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
