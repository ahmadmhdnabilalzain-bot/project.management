import { describe, expect, it } from 'vitest';
import { disciplineOf } from './disciplines';

describe('disciplineOf', () => {
  it.each([
    ['AR', 'architecture'],
    ['architecture', 'architecture'],
    ['STR', 'structure'],
    ['ME', 'mechanical'],
    ['mep', 'mep'],
  ])('names_%s', (code, name) => {
    expect(disciplineOf(code)).toBe(name);
  });

  it('leaves_a_code_it_does_not_know_to_the_project', () => {
    expect(disciplineOf('ZZ')).toBeUndefined();
  });
});
