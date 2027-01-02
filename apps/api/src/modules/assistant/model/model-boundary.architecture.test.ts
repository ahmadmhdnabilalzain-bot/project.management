/** The provider's library is reached from one file, and that file is never used bare (ADR-0008). */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
  .map((path) => ({
    path: relative(SRC, join(SRC, path)),
    text: readFileSync(join(SRC, path), 'utf8'),
  }));

const importing = (what: string): string[] =>
  sources.filter(({ text }) => text.includes(what)).map(({ path }) => path);

describe('the way to an outside model', () => {
  it('imports the provider library in the adapter alone', () => {
    expect(importing("from '@anthropic-ai/")).toEqual([
      'modules/assistant/model/provider-model.adapter.ts',
    ]);
  });

  it('builds the adapter only where personal data is removed first', () => {
    expect(importing("from './provider-model.adapter.js'")).toEqual([
      'modules/assistant/model/model-from-config.ts',
    ]);
  });
});
