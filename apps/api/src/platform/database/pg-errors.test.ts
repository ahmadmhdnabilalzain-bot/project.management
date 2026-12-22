import { describe, expect, it } from 'vitest';
import { isCheckViolation, isForeignKeyViolation, isUniqueViolation } from './pg-errors.js';

const wrapped = (code: string, constraint: string) =>
  new Error('Failed query', { cause: Object.assign(new Error('pg'), { code, constraint }) });

describe('isForeignKeyViolation', () => {
  it('matches a wrapped 23503 on a named constraint', () => {
    expect(isForeignKeyViolation(wrapped('23503', 'a_fk'), ['b_fk', 'a_fk'])).toBe(true);
  });

  it('matches an unwrapped driver error too', () => {
    expect(isForeignKeyViolation({ code: '23503', constraint: 'a_fk' }, ['a_fk'])).toBe(true);
  });

  it.each([
    ['another constraint', wrapped('23503', 'other_fk')],
    ['a unique violation', wrapped('23505', 'a_fk')],
    ['a plain error', new Error('boom')],
    ['a non-object', 'text'],
    ['undefined', undefined],
  ])('does not match %s', (_label, error) => {
    expect(isForeignKeyViolation(error, ['a_fk'])).toBe(false);
  });

  it('never matches with an empty constraint list (no blanket catch)', () => {
    expect(isForeignKeyViolation(wrapped('23503', 'a_fk'), [])).toBe(false);
  });
});

describe('isUniqueViolation', () => {
  it('matches the named constraint only', () => {
    expect(isUniqueViolation(wrapped('23505', 'u'), 'u')).toBe(true);
    expect(isUniqueViolation(wrapped('23505', 'u'), 'v')).toBe(false);
    expect(isUniqueViolation(wrapped('23503', 'u'), 'u')).toBe(false);
  });
});

describe('isCheckViolation', () => {
  it('matches a wrapped 23514 on the named constraint only', () => {
    expect(isCheckViolation(wrapped('23514', 'c'), 'c')).toBe(true);
    expect(isCheckViolation(wrapped('23514', 'c'), 'd')).toBe(false);
    expect(isCheckViolation(wrapped('23505', 'c'), 'c')).toBe(false);
  });
});
