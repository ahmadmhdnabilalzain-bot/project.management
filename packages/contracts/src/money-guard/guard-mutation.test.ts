import { describe, expect, it } from 'vitest';
import { GUARD_TABLE } from './guard-table.js';
import { MAGNITUDES } from './magnitudes.js';
import { createMoneyScanner } from './scan.js';

/**
 * Mutation check: a table row that no test depends on is a row someone can delete without a
 * failure. For each row, build the scanner WITHOUT it and require that at least one of the
 * row's own positive examples is no longer refused by that row. If another row covers every
 * example, this row is redundant (or its examples are weak) and the test says which.
 */
describe('mutation: every guard row is load-bearing', () => {
  it.each(GUARD_TABLE.map((row) => [row.id, row] as const))(
    'removing %s lets one of its own positives through',
    (_id, row) => {
      const mutated = createMoneyScanner(GUARD_TABLE.filter((other) => other.id !== row.id));
      const slipped = row.positives.filter((text) => mutated(text).clean);
      expect(
        slipped.length,
        `${row.id} is covered by another row for every positive`,
      ).toBeGreaterThan(0);
    },
  );

  it.each(MAGNITUDES.map((magnitude) => [magnitude.id, magnitude] as const))(
    'removing magnitude %s lets its example through',
    (_id, magnitude) => {
      const mutated = createMoneyScanner(
        GUARD_TABLE,
        MAGNITUDES.filter((other) => other.id !== magnitude.id),
      );
      expect(mutated(magnitude.example).clean, magnitude.example).toBe(true);
    },
  );

  it('the full table refuses what the mutated table passes (the check can fail)', () => {
    const full = createMoneyScanner(GUARD_TABLE);
    const empty = createMoneyScanner([]);
    expect(full('AED 5').clean).toBe(false);
    expect(empty('AED 5').clean).toBe(true);
  });
});
