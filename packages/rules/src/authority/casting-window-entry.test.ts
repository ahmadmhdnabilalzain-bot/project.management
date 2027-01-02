import { describe, expect, it } from 'vitest';
import { castingWindowEntrySchema, CASTING_WINDOW_KEY } from './casting-window-entry.js';
import { DEMO_AUTHORITY_PACK } from './demo-pack.js';
import { validateAuthorityPack } from './validate-pack.js';

const VALID = {
  schema: 1,
  title: { en: 'Casting window', ar: null },
  days: 7,
  inspectionTypes: ['structural_pour'],
};

const withRule = (value: unknown) => ({
  ...DEMO_AUTHORITY_PACK,
  rules: [{ key: CASTING_WINDOW_KEY, value: { type: 'parameters', value } }],
});

describe('the casting window rule', () => {
  it('reads the days and the inspection types that open a window', () => {
    expect(castingWindowEntrySchema.parse(VALID)).toEqual(VALID);
  });

  it.each([
    ['no day at all', { ...VALID, days: 0 }],
    ['a part of a day', { ...VALID, days: 1.5 }],
    ['no inspection type', { ...VALID, inspectionTypes: [] }],
    ['a field it does not know', { ...VALID, hours: 12 }],
  ])('refuses %s, in the pack check too', (_name, value) => {
    expect(castingWindowEntrySchema.safeParse(value).success).toBe(false);
    expect(validateAuthorityPack(withRule(value)).map((issue) => issue.code)).toContain(
      'ENTRY_INVALID',
    );
  });

  it('is in the demo pack, so the demo shows it', () => {
    const rule = DEMO_AUTHORITY_PACK.rules.find((one) => one.key === CASTING_WINDOW_KEY);
    expect(rule?.value).toMatchObject({ type: 'parameters' });
  });
});
