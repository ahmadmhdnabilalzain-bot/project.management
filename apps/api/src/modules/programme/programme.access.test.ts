/** The checks no session reaches: a reader's role never holds the right they stand behind. */
import { describe, expect, it } from 'vitest';
import { assertMayCommit } from './programme.access.js';

describe('who may commit', () => {
  it('refuses_a_reader_as_not_there', () => {
    expect(() => {
      assertMayCommit('reader');
    }).toThrow(expect.objectContaining({ status: 404 }) as Error);
  });

  it.each(['owner', 'own'] as const)('lets_%s_through', (reach) => {
    expect(() => {
      assertMayCommit(reach);
    }).not.toThrow();
  });
});
