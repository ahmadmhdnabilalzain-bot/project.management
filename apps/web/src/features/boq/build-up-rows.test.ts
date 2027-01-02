import { describe, expect, it } from 'vitest';
import { emptyRow, readRow, rowOf } from './build-up-rows';

const typed = { ...emptyRow('a'), name: 'Ready-mix', unit: 'm3', quantity: '1.05', cost: '300' };

describe('a typed component', () => {
  it('is read with its money in fils and its percentage in basis points', () => {
    expect(readRow({ ...typed, uplift: '2.5' })).toEqual({
      part: {
        kind: 'material',
        name: 'Ready-mix',
        unit: 'm3',
        quantity: '1.05',
        unitCostMinor: 30_000,
        upliftBp: 250,
      },
    });
  });

  it('takes Arabic-Indic digits', () => {
    const read = readRow({ ...typed, quantity: '١٫٠٥', cost: '٣٠٠' });
    expect(read).toMatchObject({ part: { quantity: '1.05', unitCostMinor: 30_000 } });
  });

  it('forgets the addition of a kind that carries none', () => {
    expect(readRow({ ...typed, kind: 'plant', uplift: '5' })).toMatchObject({
      part: { upliftBp: 0 },
    });
  });

  it('names every field that cannot be read', () => {
    const read = readRow({ ...typed, name: ' ', quantity: '0', cost: '1.005', uplift: 'x' });
    expect(read).toEqual({ faults: ['name', 'quantity', 'cost', 'uplift'] });
  });

  it('comes back from the server as it was typed', () => {
    const part = { ...typed, quantity: '1.05', unitCostMinor: 30_000, upliftBp: 250 };
    expect(rowOf(part, 'a')).toMatchObject({ cost: '300.00', uplift: '2.5' });
    expect(rowOf({ ...part, upliftBp: 1_000 }, 'a').uplift).toBe('10');
    expect(rowOf({ ...part, upliftBp: 0 }, 'a').uplift).toBe('');
  });
});
