import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clientFolderProblem } from './client-folder-check.js';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folderWith(disabled: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'client-'));
  created.push(dir);
  writeFileSync(join(dir, 'modules.json'), JSON.stringify({ schemaVersion: 1, disabled }));
  return dir;
}

describe('the check of a new client folder', () => {
  it('accepts a module list the product can run with', () => {
    expect(clientFolderProblem(folderWith(['tendering']))).toBeUndefined();
  });

  it('refuses a name that is not a module', () => {
    expect(clientFolderProblem(folderWith(['tendring']))).toContain('tendring');
  });

  it('refuses switching off a module that another one needs', () => {
    expect(clientFolderProblem(folderWith(['forms']))).toContain('quality');
  });

  // The API reads the whole folder at startup, not only the module list.
  it('refuses a theme the product would not start with', () => {
    const dir = folderWith([]);
    writeFileSync(
      join(dir, 'theme.json'),
      JSON.stringify({ schemaVersion: 1, light: { 'no-such-token': '#14612f' } }),
    );

    expect(clientFolderProblem(dir)).toContain('no-such-token');
  });

  it('refuses a folder that does not exist', () => {
    expect(clientFolderProblem(join(folderWith([]), 'absent'))).toContain('does not exist');
  });
});
