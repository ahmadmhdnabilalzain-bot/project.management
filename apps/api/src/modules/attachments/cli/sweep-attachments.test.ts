import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from '../../../../test/support/installation-identity.js';

const ENTRYPOINT = fileURLToPath(new URL('./sweep-attachments.ts', import.meta.url));

describe('the sweeper entrypoint', () => {
  it('says why it cannot start in one stamped log line, and exits 1', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
      env: {
        PATH: process.env['PATH'] ?? '',
        NODE_ENV: 'production',
        DEPLOYMENT_PROFILE: 'production',
        ...TEST_INSTALLATION,
      },
      encoding: 'utf8',
      timeout: 30_000,
    });

    expect(run.status).toBe(1);
    expect(JSON.parse(run.stdout.trim())).toMatchObject({
      service: 'attachment-sweeper',
      client: TEST_INSTALLATION.CLIENT_NAME,
      commit: TEST_INSTALLATION.APP_COMMIT,
      code: 'CONFIG_INVALID',
    });
  });
});
