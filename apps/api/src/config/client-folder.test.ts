import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processModuleSwitches } from './client-folder-config.js';
import { fromRepository } from './repository-paths.js';
import type * as repositoryPaths from './repository-paths.js';
import { ConfigValidationError, loadConfig } from './load-config.js';

const environment = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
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
  // The one test that reads `client/` itself, which the set-up file redirects for every other: a
  // copy whose `modules.json` breaks a module rule has to fail here, before it is installed.
  it("reads the repository's own folder, and accepts it", async () => {
    const actual = await vi.importActual<typeof repositoryPaths>('./repository-paths.js');
    const own = { ...environment, CLIENT_DIR: actual.fromRepository('client') };
    expect(loadConfig(own).clientFolder).toEqual(
      expect.objectContaining({ disabledModules: expect.any(Array) as unknown }),
    );
  });

  it('reads the folder named by CLIENT_DIR', () => {
    const client = { slug: 'acme', displayName: { en: 'Acme', ar: 'أكمي' } };
    const dir = clientDir({ 'settings.json': JSON.stringify({ schemaVersion: 1, client }) });
    expect(loadConfig({ ...environment, CLIENT_DIR: dir }).clientFolder.client).toEqual(client);
  });

  const modules = (...disabled: string[]) => ({
    'modules.json': JSON.stringify({ schemaVersion: 1, disabled }),
  });

  it("switches off the modules of the client's list", () => {
    const config = loadConfig({
      ...environment,
      CLIENT_DIR: clientDir(modules('attendance', 'payroll')),
    });
    expect(config.moduleSwitches.disabled).toEqual(['attendance', 'payroll', 'regulations']);
  });

  it('refuses a list in both the folder and MODULES_DISABLED, rather than pick one', () => {
    const CLIENT_DIR = clientDir(modules('attendance'));
    expect(() => loadConfig({ ...environment, CLIENT_DIR, MODULES_DISABLED: 'quality' })).toThrow(
      /MODULES_DISABLED: and CLIENT_DIR\/modules\.json both name modules/,
    );
  });

  it('holds the client list to the same rules and names the file', () => {
    const CLIENT_DIR = clientDir(modules('document-control'));
    expect(() => loadConfig({ ...environment, CLIENT_DIR })).toThrow(
      /CLIENT_DIR\/modules\.json: "quality" requires "document-control"/,
    );
  });

  it('refuses a client list that would switch sign-in off', () => {
    const CLIENT_DIR = clientDir(modules('auth-session'));
    expect(() => loadConfig({ ...environment, CLIENT_DIR })).toThrow(
      /"auth-session" is a core module/,
    );
  });

  it('gives the relay and the worker the same list as the API', () => {
    const CLIENT_DIR = clientDir(modules('attendance', 'payroll'));
    expect(processModuleSwitches({ CLIENT_DIR }, '').disabled).toEqual([
      'attendance',
      'payroll',
      'regulations',
    ]);
    expect(() => processModuleSwitches({ CLIENT_DIR }, 'quality')).toThrow(ConfigValidationError);
  });

  it('accepts the module list of the example folder', () => {
    const CLIENT_DIR = fromRepository('packages/client-config/example');
    expect(processModuleSwitches({ CLIENT_DIR }, '').disabled).toEqual(['quality', 'regulations']);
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
