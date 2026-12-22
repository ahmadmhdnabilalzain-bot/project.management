import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const API_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** A request for a level, in TypeScript options or in SQL; prose such as "REPEATABLE READ" does not count. */
const SETS_ISOLATION =
  /isolationLevel\s*:|(set|begin|start transaction)\b[^;\n]*isolation level|default_transaction_isolation/i;

function sources(directory: string): string[] {
  return readdirSync(join(API_ROOT, directory), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|sql)$/.test(name) && !name.endsWith('.test.ts'))
    .map((name) => join(API_ROOT, directory, name));
}

describe('transaction isolation', () => {
  it('stays at READ COMMITTED: the membership and record-only triggers rely on it', () => {
    const files = [...sources('src'), ...sources('drizzle')];

    const offenders = files
      .filter((file) => SETS_ISOLATION.test(readFileSync(file, 'utf8')))
      .map((file) => relative(API_ROOT, file));

    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
