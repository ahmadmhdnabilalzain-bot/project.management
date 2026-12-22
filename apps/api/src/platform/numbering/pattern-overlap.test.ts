import { describe, expect, it } from 'vitest';
import { numberTaken } from './numbering.errors.js';
import { patternsOverlap } from './pattern-overlap.js';
import { parseNumberPattern, type PatternPart } from './number-pattern.js';

const parts = (pattern: string): readonly PatternPart[] => {
  const parsed = parseNumberPattern(pattern, 'project_type');
  if (!parsed.ok) throw new Error(`${pattern}: ${parsed.problem}`);
  return parsed.parts;
};

const overlap = (a: string, b: string) => patternsOverlap(parts(a), parts(b), 'AZR');

describe('patternsOverlap: can two patterns print the same reference?', () => {
  it.each([
    ['X-{SEQ:4}', 'X-{SEQ:4}'],
    ['X-{SEQ:4}', 'X-{SEQ:2}'],
    ['{PROJ}-{SEQ:4}', 'AZR-{SEQ:4}'],
    ['{DISC}-{SEQ:4}', '{TYPE}-{SEQ:4}'],
    ['{ORG}-{SEQ:4}', '{YY}-{SEQ:4}'],
    ['X{YY}-{SEQ:2}', 'X26-{SEQ:2}'],
    ['X{YYYY}-{SEQ:2}', 'X2026-{SEQ:2}'],
    ['{LEVEL}-{SEQ:4}', '{YYYY}-{SEQ:4}'],
    ['X-0{SEQ:4}', 'X-{SEQ:4}'],
    // Sequence 10000 of the first is the six digits of the second.
    ['X-0{SEQ:4}', 'X-{SEQ:6}'],
  ])('%s and %s can', (a, b) => {
    expect(overlap(a, b)).toBe(true);
    expect(overlap(b, a)).toBe(true);
  });

  it.each([
    ['RFI-{PROJ}-{SEQ:4}', 'EI-{PROJ}-{SEQ:4}'],
    ['X-{SEQ:4}', 'X/{SEQ:4}'],
    ['X-{SEQ:4}', 'X-{SEQ:4}-A'],
    ['X-0{SEQ:4}', 'X-1{SEQ:4}'],
    ['X{YYYY}-{SEQ:2}', 'X26-{SEQ:2}'],
    ['{PROJ}-{SEQ:4}', 'ABC-{SEQ:4}'],
    ['{ORG}-{SEQ:4}', '{ORG}-{DISC}-{SEQ:4}'],
    // A free code is not matched against literal text: the register refuses a real duplicate.
    ['{ORG}-{SEQ:4}', 'RFI-{SEQ:4}'],
    ['{ORG}/{SEQ:3}', '{PROJ}/{SEQ:3}'],
    ['A-{ORG}-{SEQ:4}', 'A-B-{SEQ:4}'],
  ])('%s and %s cannot', (a, b) => {
    expect(overlap(a, b)).toBe(false);
    expect(overlap(b, a)).toBe(false);
  });

  it('answers for the longest patterns the grammar allows without blowing up', () => {
    const long = '{ORG}-{DISC}-{TYPE}-{ZONE}-{ORG}-{DISC}-{TYPE}-{SEQ:8}';
    const started = Date.now();

    expect(overlap(long, long)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('numberTaken', () => {
  it('says nothing about the owner when the caller cannot see it', () => {
    const error = numberTaken('X-0001', undefined);

    expect(error.message).not.toContain('series');
    expect(error.clientParams).toBeUndefined();
  });
});
