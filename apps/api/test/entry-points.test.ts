import { spawn } from 'node:child_process';
import { type AddressInfo, createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { TEST_INSTALLATION } from './support/installation-identity.js';

/**
 * What the real entry points write when they start or refuse to: every line is JSON and says which
 * process and which installation wrote it. Run as child processes, because the loggers write to
 * the file descriptor and the entry points end the process.
 */

interface Outcome {
  readonly code: number | null;
  readonly lines: Record<string, unknown>[];
}

/** With `stopAfter`, sends SIGTERM once that text was printed; otherwise waits for the exit. */
async function runEntry(
  file: string,
  env: Record<string, string>,
  stopAfter?: string,
  args: readonly string[] = [],
): Promise<Outcome> {
  const printed: string[] = [];
  const child = spawn(process.execPath, ['--import', 'tsx', file, ...args], {
    env: { PATH: process.env['PATH'] ?? '', ...TEST_INSTALLATION, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => {
      printed.push(chunk.toString());
      if (stopAfter !== undefined && printed.join('').includes(stopAfter)) {
        child.kill('SIGTERM');
      }
    });
  }
  // A process that neither ends nor prints the text must not outlive the test.
  const limit = setTimeout(() => child.kill('SIGKILL'), 25_000);
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  clearTimeout(limit);
  const lines = printed.join('').split('\n').filter(Boolean);
  return { code, lines: lines.map((line) => JSON.parse(line) as Record<string, unknown>) };
}

/** The API takes no port 0, so ask the system for one that is free now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const stamp = {
  client: TEST_INSTALLATION.CLIENT_NAME,
  version: TEST_INSTALLATION.APP_VERSION,
  commit: TEST_INSTALLATION.APP_COMMIT,
};

describe('an entry point with a configuration it refuses', () => {
  it.each([
    ['api', 'src/main.ts'],
    ['api', 'src/platform/telemetry/register.ts'],
    ['relay', 'src/platform/telemetry/register-relay.ts'],
    ['worker', 'src/platform/telemetry/register-worker.ts'],
    ['relay', 'src/relay.ts'],
    ['worker', 'src/worker.ts'],
  ])('ends the %s with exit code 1 and one stamped line (%s)', async (service, file) => {
    const { code, lines } = await runEntry(file, { DEPLOYMENT_PROFILE: 'production' });

    expect(code).toBe(1);
    expect(lines).toEqual([expect.objectContaining({ ...stamp, service, code: 'CONFIG_INVALID' })]);
  });
});

describe('the republish command with a bad URL setting', () => {
  it.each(['VALKEY_URL', 'EVENTS_RELAY_DATABASE_URL', 'DATABASE_URL'])(
    'names %s and prints its value nowhere',
    async (variable) => {
      const { code, lines } = await runEntry(
        'src/processes/republish.ts',
        {
          DEPLOYMENT_PROFILE: 'production',
          TELEMETRY_MODE: 'off',
          VALKEY_URL: 'rediss://:valkey-fixture-password@localhost:6379',
          EVENTS_RELAY_DATABASE_URL:
            'postgres://pm_relay:relay-fixture-password@localhost:5432/pm?sslmode=verify-full',
          EVENTS_SIGNING_KEY_ID: 'k1',
          EVENTS_SIGNING_PRIVATE_KEY: 'c2lnbmluZw==',
          [variable]: 'postgres://[private-marker',
        },
        undefined,
        ['--consumer', 'any', '--since', '2026-01-01T00:00:00Z'],
      );

      expect(code).toBe(1);
      expect(JSON.stringify(lines)).toContain(variable);
      expect(JSON.stringify(lines)).not.toContain('private-marker');
    },
  );
});

describe('the API', () => {
  it('keeps the lines Nest wrote before its logger was in place', async () => {
    const { lines } = await runEntry(
      'src/main.ts',
      {
        DEPLOYMENT_PROFILE: 'local',
        TELEMETRY_MODE: 'off',
        HOST: '127.0.0.1',
        PORT: String(await freePort()),
        // Nothing listens on port 1. The local profile starts without a database.
        DATABASE_URL: 'postgres://pm_app:pw-fixture@127.0.0.1:1/pm',
      },
      'API started',
    );

    expect(lines).toContainEqual(expect.objectContaining({ context: 'InstanceLoader' }));
    expect(lines).toContainEqual(expect.objectContaining({ message: 'API started' }));
    for (const line of lines) {
      expect(line).toMatchObject({ ...stamp, service: 'api' });
    }
  });
});
