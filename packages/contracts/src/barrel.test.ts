import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as contracts from './index.js';
import { PROBLEM_CODES } from './problem.js';

const SRC = dirname(fileURLToPath(import.meta.url));

const barrelFolders = (): string[] =>
  [
    ...readFileSync(join(SRC, 'index.ts'), 'utf8').matchAll(
      /^export \* from '\.\/([^/]+)\/index\.js';$/gm,
    ),
  ].map((m) => m[1] ?? '');

const foldersWithIndex = (): string[] =>
  readdirSync(SRC, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(SRC, e.name, 'index.ts')))
    .map((e) => e.name);

describe('contracts barrel', () => {
  it('lists_the_module_folders_in_alphabetical_order', () => {
    const folders = barrelFolders();
    expect(folders).toEqual([...folders].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  });

  it('lists_no_folder_twice', () => {
    const folders = barrelFolders();
    expect(folders.filter((folder, index) => folders.indexOf(folder) !== index)).toEqual([]);
  });

  it('exports_every_folder_that_has_an_index', () => {
    const exported = new Set(barrelFolders());
    expect(
      foldersWithIndex().filter((folder) => !exported.has(folder)),
      "add `export * from './<folder>/index.js';` to packages/contracts/src/index.ts",
    ).toEqual([]);
  });
});

describe('problem codes', () => {
  /**
   * The shared catalogue is `PROBLEM_CODES` in `problem.ts`. A module's own codes are an object
   * named `<NAME>_PROBLEM_CODES`, exported from its folder. The same code string must not be
   * defined twice, in one place or across folders: one condition has one code.
   */
  const definitions = (): { source: string; code: string }[] => {
    const found: { source: string; code: string }[] = Object.values(PROBLEM_CODES).map((code) => ({
      source: 'PROBLEM_CODES',
      code,
    }));
    for (const [name, value] of Object.entries(contracts)) {
      if (
        name.endsWith('_PROBLEM_CODES') &&
        name !== 'PROBLEM_CODES' &&
        typeof value === 'object'
      ) {
        for (const code of Object.values(value as Record<string, string>))
          found.push({ source: name, code });
      }
    }
    return found;
  };

  it('defines_no_problem_code_twice_across_folders', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const { source, code } of definitions()) {
      const first = seen.get(code);
      if (first !== undefined) clashes.push(`${code} in ${first} and ${source}`);
      else seen.set(code, source);
    }
    expect(clashes).toEqual([]);
  });

  it('writes_every_code_in_upper_snake_case', () => {
    expect(definitions().filter(({ code }) => !/^[A-Z][A-Z0-9_]*$/.test(code))).toEqual([]);
  });
});
