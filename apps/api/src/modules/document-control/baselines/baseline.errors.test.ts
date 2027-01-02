import { describe, expect, it } from 'vitest';
import { asConflict } from './baseline.errors.js';

const refusal = (fields: object) => new Error('query failed', { cause: fields });

describe('what the database refuses of a baseline set', () => {
  it.each([
    ['a set already in force', { code: '23505', constraint: 'baseline_sets_one_in_force_uq' }],
    ['a change of a frozen set', { code: 'BL001' }],
  ])('is a conflict for %s', (_case, fields) => {
    expect(() => asConflict(refusal(fields))).toThrow(expect.objectContaining({ status: 409 }));
  });

  it('is left as it is for anything else', () => {
    const other = refusal({ code: '23505', constraint: 'baseline_sets_name_uq' });

    expect(() => asConflict(other)).toThrow(other);
  });
});
