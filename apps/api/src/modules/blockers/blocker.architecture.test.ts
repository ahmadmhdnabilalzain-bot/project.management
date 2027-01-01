import { readFileSync, readdirSync } from 'node:fs';
import { sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Design `blocker-register.md` section 3: nothing outside the repository reads or writes the
 * register's tables, so no query can skip the visibility contract. Other modules use the port.
 */
const SOURCE = fileURLToPath(new URL('../../', import.meta.url));
const ALLOWED = [
  'modules/blockers/blocker.late.repository.ts',
  'modules/blockers/blocker.overview.repository.ts',
  'modules/blockers/blocker.queries.ts',
  'modules/blockers/blocker.repository.ts',
  'modules/blockers/blockers.table-classes.ts',
  'platform/database/schema/blockers.ts',
  'platform/database/schema/index.ts',
];
/** The drizzle table objects, or the table names in raw SQL. */
const TOUCHES =
  /\bblockerUpdates\b|\bblocker_updates\b|import\s*\{[^}]*\bblockers\b[^}]*\}\s*from\s*'[^']*schema|\b(?:from|join|into|update)\s+"?blockers\b/i;

const touching = (): string[] =>
  readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .filter((file) => TOUCHES.test(readFileSync(`${SOURCE}${file}`, 'utf8')))
    .map((file) => file.split(sep).join('/'))
    .filter((file) => !ALLOWED.includes(file));

describe('the blocker tables', () => {
  it('are referenced only by the repository', () => {
    expect(touching()).toEqual([]);
  });

  it('would be found however another module reached them', () => {
    for (const line of [
      "import { blockers } from '../../platform/database/schema/index.js';",
      'sql`select id from blockers`',
      'sql`insert into blocker_updates (id) values (1)`',
    ]) {
      expect(TOUCHES.test(line)).toBe(true);
    }
  });
});
