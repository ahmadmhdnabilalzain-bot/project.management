import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const API_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** A request for a level, in TypeScript options or in SQL; prose such as "REPEATABLE READ" does not count. */
const SETS_ISOLATION =
  /isolationLevel\s*:|(set|begin|start transaction)\b[^;\n]*isolation level|default_transaction_isolation/i;

/** A transaction that can write nothing fires no trigger, so it may read one snapshot. */
const READ_ONLY_SNAPSHOT = /isolationLevel:\s*'repeatable read',\s*accessMode:\s*'read only'/g;

const asksForALevel = (source: string): boolean =>
  SETS_ISOLATION.test(source.replace(READ_ONLY_SNAPSHOT, ''));

function sources(directory: string): string[] {
  return readdirSync(join(API_ROOT, directory), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|sql)$/.test(name) && !name.endsWith('.test.ts'))
    .map((name) => join(API_ROOT, directory, name));
}

describe('transaction isolation', () => {
  it('stays at READ COMMITTED for every writer: the membership triggers rely on it', () => {
    const files = [...sources('src'), ...sources('drizzle')];

    const offenders = files
      .filter((file) => asksForALevel(readFileSync(file, 'utf8')))
      .map((file) => relative(API_ROOT, file));

    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it('lets no transaction that can write ask for another level', () => {
    for (const source of [
      "{ isolationLevel: 'repeatable read' }",
      "{ isolationLevel: 'repeatable read', accessMode: 'read write' }",
      "{ isolationLevel: 'serializable', accessMode: 'read only' }",
    ]) {
      expect(asksForALevel(source)).toBe(true);
    }
  });
});
