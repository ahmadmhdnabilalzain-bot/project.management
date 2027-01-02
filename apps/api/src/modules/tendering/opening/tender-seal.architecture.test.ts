/** Who may turn a sealed envelope back into words (design tender.md 4.5 and 4.6). */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCE = fileURLToPath(new URL('../../..', import.meta.url));

const sources = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => join(SOURCE, name));

const filesWith = (pattern: RegExp, under = '') =>
  sources
    .filter((file) => relative(SOURCE, file).startsWith(under))
    .filter((file) => pattern.test(readFileSync(file, 'utf8')))
    .map((file) => relative(SOURCE, file))
    .sort();

describe('opening a sealed envelope', () => {
  it('unwraps a bid key in one place of the tender module', () => {
    expect(filesWith(/unwrapDataKey\(/, 'modules/tendering')).toEqual([
      'modules/tendering/bidding/bid-seal.ts',
    ]);
  });

  // The bidder reading its own bid, and the host at the opening. Nothing else.
  it('is called by the bidder’s own service and by the opening only', () => {
    expect(filesWith(/\bseal\.open\(/)).toEqual([
      'modules/tendering/bidding/bid.service.ts',
      'modules/tendering/opening/tender-seal.ts',
    ]);
  });

  it('is not used outside the tender module', () => {
    const users = filesWith(/from '.*bid-seal\.js'/);

    expect(users.filter((file) => !file.startsWith('modules/tendering/'))).toEqual([]);
  });
});
