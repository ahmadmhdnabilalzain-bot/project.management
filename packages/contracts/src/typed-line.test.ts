import { describe, expect, it } from 'vitest';
import { typedLine } from './typed-line.js';

const schema = typedLine(40);

describe('typedLine', () => {
  it.each([
    ['a tab', 'Stone\tcladding'],
    ['a line break', 'Stone\ncladding'],
    ['a zero-width space', 'Stone\u200Bcladding'],
    ['a zero-width joiner', 'Stone\u200Dcladding'],
    ['a byte order mark inside', 'Stone\uFEFFcladding'],
    ['a right-to-left override', 'Stone \u202Egnidalc'],
    ['a direction isolate', 'Stone \u2067cladding'],
    ['an Arabic letter mark', 'Stone\u061C'],
    ['a line separator', 'Stone\u2028cladding'],
    ['a variation selector', 'Stone\uFE0F'],
  ])('refuses %s', (_name, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });

  it('keeps English and Arabic text, trimmed', () => {
    expect(schema.parse('  Stone cladding  ')).toBe('Stone cladding');
    expect(schema.parse('كسوة حجرية مُشَكَّلة')).toBe('كسوة حجرية مُشَكَّلة');
  });

  it('refuses an empty line, a long one and an amount', () => {
    expect(schema.safeParse('   ').success).toBe(false);
    expect(schema.safeParse('x'.repeat(41)).success).toBe(false);
    expect(schema.safeParse('Stone for AED 40,000').success).toBe(false);
  });
});
