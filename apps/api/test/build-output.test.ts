import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Test doubles (for example the in-memory signing keys of ADR-0013 D3) live in `testing`
 * directories. Leaving them out of the build means no shipped process can construct one.
 */
const buildConfig = JSON.parse(
  readFileSync(new URL('../tsconfig.build.json', import.meta.url), 'utf8'),
) as { exclude: string[] };

describe('the shipped build', () => {
  it('leaves test doubles out', () => {
    expect(buildConfig.exclude).toContain('src/**/testing/**');
  });
});
