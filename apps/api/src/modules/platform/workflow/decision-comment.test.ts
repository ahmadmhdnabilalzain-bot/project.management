import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decisionComment } from './decision-comment.js';

describe('decisionComment', () => {
  it('trims the words and hashes exactly what is stored', () => {
    expect(decisionComment('  The grid is wrong. \n')).toEqual({
      text: 'The grid is wrong.',
      sha256: createHash('sha256').update('The grid is wrong.', 'utf8').digest('hex'),
    });
  });

  it.each(['   ', 'x'.repeat(4001), 'a\u0000b'])('refuses what cannot be stored', (raw) => {
    expect(() => decisionComment(raw)).toThrow(expect.objectContaining({ status: 400 }) as Error);
  });
});
