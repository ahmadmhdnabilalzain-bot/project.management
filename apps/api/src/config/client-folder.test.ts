import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigValidationError, loadConfig } from './load-config.js';

const environment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
} as const;

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function clientDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'client-'));
  created.push(dir);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

describe('the client folder at startup', () => {
  it("reads the repository's own folder by default", () => {
    expect(loadConfig(environment).clientFolder).toEqual(
      expect.objectContaining({ disabledModules: expect.any(Array) as unknown }),
    );
  });

  it('reads the folder named by CLIENT_DIR', () => {
    const dir = clientDir({
      'modules.json': JSON.stringify({ schemaVersion: 1, disabled: ['quality'] }),
    });
    expect(loadConfig({ ...environment, CLIENT_DIR: dir }).clientFolder.disabledModules).toEqual([
      'quality',
    ]);
  });

  it('stops startup and names the file and the key when the folder is wrong', () => {
    const dir = clientDir({ 'settings.json': '{"schemaVersion":1,"clinet":{}}' });
    expect(() => loadConfig({ ...environment, CLIENT_DIR: dir })).toThrow(ConfigValidationError);
    expect(() => loadConfig({ ...environment, CLIENT_DIR: dir })).toThrow(
      /CLIENT_DIR\/settings\.json: Unrecognized key: "clinet"/,
    );
  });

  it('refuses a folder that does not exist', () => {
    expect(() => loadConfig({ ...environment, CLIENT_DIR: '/nonexistent-client' })).toThrow(
      /does not exist/,
    );
  });
});
