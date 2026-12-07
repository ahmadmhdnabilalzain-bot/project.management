import { describe, expect, it, vi } from 'vitest';
import { testConfig } from '../../../test/support/attachments-fixtures.js';
import { AttachmentsModule } from './attachments.module.js';

describe('AttachmentsModule startup', () => {
  it('warns loudly when the local profile is active', () => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(testConfig({ DEPLOYMENT_PROFILE: 'local' }), logger).onModuleInit();

    expect(logger.warn).toHaveBeenCalledWith(
      { deploymentProfile: 'local' },
      expect.stringContaining('without a scan') as unknown,
    );
  });

  it.each(['demo', 'production'])('stays quiet in the %s profile', (profile) => {
    const logger = { warn: vi.fn() };

    new AttachmentsModule(
      testConfig({ DEPLOYMENT_PROFILE: profile, TELEMETRY_MODE: 'off' }),
      logger,
    ).onModuleInit();

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
