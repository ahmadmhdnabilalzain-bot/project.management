import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authTestEnvironment } from '../src/config/auth-test-environment.js';
import { type EmptyInstallations, startEmptyInstallations } from './support/empty-installation.js';

/** The command as an operator runs it: a process of its own, configured by its environment. */

const DEV_KEY_BYTES = 32;
const ORIGIN = 'https://app.example.test';
const PROCESS_TIMEOUT_MS = 60_000;
const ARGS = [
  '--company',
  'Host Developments',
  '--party-type',
  'developer',
  '--display-name',
  'First Admin',
  '--email',
  'first.admin@example.test',
];

let installations: EmptyInstallations;

beforeAll(async () => {
  installations = await startEmptyInstallations();
});

afterAll(async () => {
  await installations.stop();
});

async function run(environment: Record<string, string>, args: readonly string[]) {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/modules/tenancy/cli/install-first-admin.ts', ...args],
      { env: { ...process.env, ...environment }, timeout: PROCESS_TIMEOUT_MS },
    );
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string };
    return { code: failed.code, stdout: failed.stdout ?? '' };
  }
}

describe('the first-administrator command', () => {
  it('prints the invitation link once, logs no name, address or token, and exits 0', async () => {
    const installation = await installations.create();
    try {
      const environment = {
        DATABASE_URL: installation.urls.app,
        DATABASE_MIGRATION_URL: installation.urls.owner,
        DEPLOYMENT_PROFILE: 'local',
        // The API's own variables, which the command finds where it runs.
        ...authTestEnvironment,
        SESSION_KEY_PROVIDER: 'local',
        CRYPTO_KEY_PROVIDER: 'development',
        CRYPTO_DEV_ROOT_KEY: randomBytes(DEV_KEY_BYTES).toString('base64'),
        CRYPTO_ESCROW_KEY_FILE: '',
        PUBLIC_ORIGIN: ORIGIN,
      };

      const { code, stdout } = await run(environment, ARGS);

      expect(code, stdout).toBe(0);
      const link = stdout.split('\n').filter((line) => line.startsWith(`${ORIGIN}/invitation#`));
      expect(link).toHaveLength(1);
      const token = link[0]?.split('#')[1] ?? '';
      const logged = stdout.replace(link[0] ?? '', '');
      expect(logged).not.toContain(token);
      expect(logged).not.toContain('first.admin@example.test');
      expect(logged).not.toContain('First Admin');
    } finally {
      await installation.close();
    }
  });

  it('exits 2 on a wrong flag and changes nothing', async () => {
    const installation = await installations.create();
    try {
      const { code } = await run({}, [...ARGS, '--nope']);

      expect(code).toBe(2);
      const { rows } = await installation.admin.query('select id from tenants');
      expect(rows).toEqual([]);
    } finally {
      await installation.close();
    }
  });
});
