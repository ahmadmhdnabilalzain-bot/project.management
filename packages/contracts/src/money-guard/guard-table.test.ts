import { describe, expect, it } from 'vitest';
import { GUARD_TABLE } from './guard-table.js';
import { MAGNITUDES } from './magnitudes.js';
import { scanForMoney } from './scan.js';

describe('guard table shape', () => {
  it('has about forty rows with unique, well-formed ids', () => {
    const ids = GUARD_TABLE.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^MG-\d{3}$/.test(id))).toBe(true);
    expect(GUARD_TABLE.length).toBeGreaterThanOrEqual(35);
  });

  it('gives every row at least one positive and one negative example', () => {
    for (const row of GUARD_TABLE) {
      expect(row.positives.length, `${row.id} positives`).toBeGreaterThan(0);
      expect(row.negatives.length, `${row.id} negatives`).toBeGreaterThan(0);
    }
  });

  it('gives every magnitude a unique id and an example that is refused', () => {
    const ids = MAGNITUDES.map((magnitude) => magnitude.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const magnitude of MAGNITUDES) {
      expect(scanForMoney(magnitude.example).clean, `${magnitude.id}: ${magnitude.example}`).toBe(
        false,
      );
    }
  });
});

describe.each(GUARD_TABLE.map((row) => [row.id, row] as const))('row %s', (_id, row) => {
  it.each(row.positives.map((text) => [text] as const))('refuses %s', (text) => {
    const result = scanForMoney(text);
    expect(result.clean).toBe(false);
  });

  it.each(row.negatives.map((text) => [text] as const))('passes %s', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });
});
