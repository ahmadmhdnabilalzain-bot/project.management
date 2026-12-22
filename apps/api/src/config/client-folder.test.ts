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
    const client = { slug: 'acme', displayName: { en: 'Acme', ar: 'أكمي' } };
    const dir = clientDir({ 'settings.json': JSON.stringify({ schemaVersion: 1, client }) });
    expect(loadConfig({ ...environment, CLIENT_DIR: dir }).clientFolder.client).toEqual(client);
  });

  it('refuses a module list until modules can be switched off', () => {
    const dir = clientDir({
      'modules.json': JSON.stringify({ schemaVersion: 1, disabled: ['quality'] }),
    });
    expect(() => loadConfig({ ...environment, CLIENT_DIR: dir })).toThrow(
      /CLIENT_DIR\/modules\.json: is not supported yet/,
    );
  });

  it('checks colours and logo too, so a mistake does not show only in the web build', () => {
    const dir = clientDir({
      'theme.json': JSON.stringify({ schemaVersion: 1, light: { critical: '#14612f' } }),
      'logo-note.txt': 'x',
    });
    expect(() => loadConfig({ ...environment, CLIENT_DIR: dir })).toThrow(
      /theme\.json[\s\S]*critical/,
    );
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
