import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../', import.meta.url));

/** Who may mark a transaction as a system writer. A request handler must never be added. */
const ALLOWED = [
  'modules/platform/workflow/timer-sweeper.ts',
  'platform/documents/jobs/canonical-copy.consumer.ts',
  'platform/documents/jobs/document-render.consumer.ts',
  'platform/documents/jobs/dxf-conversion.consumer.ts',
  // The one exception to "never a request handler": the removal of a company, which closes what a
  // suspended company left in its internal check. The database honours its name for that only.
  'platform/grants/departure-take-back.ts',
];
const HELPER = 'platform/grants/system-writer.ts';

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => ({
    file: relative(SRC, join(SRC, file)),
    text: readFileSync(join(SRC, file), 'utf8'),
  }));

const filesMatching = (pattern: RegExp): string[] =>
  sources
    .filter(({ text }) => pattern.test(text))
    .map(({ file }) => file)
    .sort();

describe('who may write GRT rows for the system', () => {
  // Any other mention, a `set_config` or a `SET LOCAL` alike, is a second way to switch it on.
  it('names the setting in the helper only', () => {
    expect(filesMatching(/app\.system_writer/)).toEqual([HELPER]);
  });

  // Matching the import, not the call, also catches an alias and a re-export.
  it('lets only the reviewed background jobs import the helper', () => {
    expect(filesMatching(/(?:from|import\()\s*'[^']*\/system-writer(?:\.js)?'/)).toEqual(ALLOWED);
  });
});
