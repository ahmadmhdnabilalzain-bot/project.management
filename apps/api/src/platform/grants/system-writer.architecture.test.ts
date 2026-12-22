import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../', import.meta.url));

/** Who may mark a transaction as a system writer. A request handler must never be added. */
const ALLOWED = ['modules/platform/workflow/timer-sweeper.ts'];
const HELPER = 'platform/grants/system-writer.ts';

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => ({
    file: relative(SRC, join(SRC, file)),
    text: readFileSync(join(SRC, file), 'utf8'),
  }));

const filesMatching = (pattern: RegExp): string[] =>
  sources
    .filter(({ file, text }) => file !== HELPER && pattern.test(text))
    .map(({ file }) => file)
    .sort();

describe('who may write GRT rows for the system', () => {
  it('only the timer sweeper marks its transactions', () => {
    expect(filesMatching(/markSystemWriter\(/)).toEqual(ALLOWED);
  });

  it('nobody sets the setting by hand', () => {
    expect(filesMatching(/set_config\([^)]*app\.system_writer/)).toEqual([]);
  });
});
