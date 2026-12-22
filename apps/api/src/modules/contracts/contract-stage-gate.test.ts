import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

/**
 * `contract` is open in every stage, so the policy guard gates neither permission below. A file that
 * starts using one checks the stage itself and is then listed here, with where it does so.
 */
const CHECKS_THE_STAGE_ITSELF: readonly string[] = [];

describe('contract:approve and contract:close', () => {
  it('are used only by files that check the project stage themselves', () => {
    const users = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts') && !/\.test(-support)?\.ts$/.test(name))
      .filter((name) => /contract:(approve|close)\b/.test(readFileSync(join(SOURCE, name), 'utf8')))
      .map((name) => relative(SOURCE, join(SOURCE, name)).replaceAll('\\', '/'))
      .sort();

    expect(users).toEqual(CHECKS_THE_STAGE_ITSELF);
  });
});
