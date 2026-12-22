/**
 * A module that cannot be built must reject `createApp`, so that `main` writes the stamped line.
 * Left to itself, Nest prints plain text and ends the process.
 */
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { loadConfig } from '../src/config/index.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a start that fails inside a module', () => {
  it('rejects, without exiting and without a line from Nest itself', async () => {
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgres://pm_app:pw-fixture@127.0.0.1:1/pm',
      PUBLIC_ORIGIN: 'https://app.example.test',
      OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
      OIDC_CLIENT_ID: 'pm-web',
      OIDC_CLIENT_SECRET: 'boot-test-only-value',
      // Nothing listens on port 1, so the session store cannot be built.
      SESSION_VALKEY_URL: 'redis://127.0.0.1:1',
      SESSION_KEY_PROVIDER: 'local',
      SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
      AUTH_IP_PEPPER: 'boot-test-pepper-of-sixteen-chars',
    });

    await expect(createApp(config)).rejects.toMatchObject({ code: 'SESSION_STORE_UNAVAILABLE' });

    expect(exit).not.toHaveBeenCalled();
    expect(written.join('')).not.toContain('[Nest]');
  });
});
