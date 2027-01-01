import { describe, expect, it } from 'vitest';
import { disciplineKey, distinctDisciplines } from './discipline.js';

describe('disciplineKey', () => {
  it.each([
    ['MEP', 'MEP'],
    ['mep', 'MEP'],
    [' Mep ', 'MEP'],
    ['\tcivil\n', 'CIVIL'],
    ['   ', ''],
  ])('reads %j as %j', (typed, key) => {
    expect(disciplineKey(typed)).toBe(key);
  });
});

describe('distinctDisciplines', () => {
  it('keeps one spelling of each discipline, in the order first seen', () => {
    expect(distinctDisciplines(['MEP', 'civil', 'mep ', 'CIVIL', 'ARC'])).toEqual([
      'mep ',
      'CIVIL',
      'ARC',
    ]);
  });
});
