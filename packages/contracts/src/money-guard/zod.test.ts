import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  isMoneyGuardIssue,
  MONEY_IN_TEXT_MESSAGE,
  moneyFreeText,
  moneyGuardRuleOf,
  TEXT_TOO_LONG_MESSAGE,
} from './zod.js';
import { MONEY_GUARD_MAX_LENGTH } from './scan.js';

const schema = z.object({
  title: moneyFreeText(z.string().trim().min(1).max(200)),
  note: moneyFreeText(z.string().max(280)).optional(),
});

describe('moneyFreeText', () => {
  it('accepts clean text and keeps the schema trimming', () => {
    expect(schema.parse({ title: '  Level 10 slab  ' })).toEqual({ title: 'Level 10 slab' });
  });

  it('rejects an amount with a marked issue at the field path, carrying the rule id and not the text', () => {
    const result = schema.safeParse({ title: 'Allow AED 450/m2' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const [issue] = result.error.issues;
      expect(issue).toBeDefined();
      if (issue !== undefined) {
        expect(isMoneyGuardIssue(issue)).toBe(true);
        expect(issue.path).toEqual(['title']);
        expect(issue.message).toBe(MONEY_IN_TEXT_MESSAGE);
        expect(moneyGuardRuleOf(issue)).toBe('MG-001');
        expect(JSON.stringify(issue)).not.toContain('450');
      }
    }
  });

  it('names no rule for an ordinary validation issue', () => {
    const result = schema.safeParse({ title: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => isMoneyGuardIssue(issue))).toBe(false);
      expect(result.error.issues.map((issue) => moneyGuardRuleOf(issue))).toEqual([undefined]);
    }
  });

  it('reports each guarded field separately', () => {
    const result = schema.safeParse({ title: '5000 dirhams', note: '$5' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join('.'))).toEqual(['title', 'note']);
    }
  });

  it('is skipped for an optional field that is absent', () => {
    expect(schema.safeParse({ title: 'ok' }).success).toBe(true);
  });

  it('leaves CON fields exempt: a field not wrapped in the helper accepts an amount', () => {
    // A CON contract (variation_commercial, tender_bid_commercial and so on) never wraps its text
    // in `moneyFreeText`; the amount belongs there (conventions section 7.8).
    const conSchema = z.object({ costNote: z.string() });
    expect(conSchema.safeParse({ costNote: 'AED 450/m2 agreed' }).success).toBe(true);
    expect(schema.safeParse({ title: 'AED 450/m2 agreed' }).success).toBe(false);
  });
});

describe('moneyFreeText and the length of a field', () => {
  it('says_too_long_and_not_amount_for_a_text_that_only_unfolds_past_the_limit', () => {
    const schema = z.object({ title: moneyFreeText(z.string().max(MONEY_GUARD_MAX_LENGTH)) });

    const result = schema.safeParse({ title: '\ufdfa'.repeat(2000) });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([TEXT_TOO_LONG_MESSAGE]);
    expect(result.error?.issues.some(isMoneyGuardIssue)).toBe(false);
  });

  it.each([
    ['no maximum', z.string()],
    ['a maximum above the guard limit', z.string().max(MONEY_GUARD_MAX_LENGTH + 1)],
  ])('refuses a schema with %s when the contract is loaded', (_label, field) => {
    expect(() => moneyFreeText(field)).toThrow(TypeError);
  });

  it('refuses a too long value by its maximum, without scanning it', () => {
    const result = z
      .object({ note: moneyFreeText(z.string().max(10)) })
      .safeParse({ note: 'AED 500 and much more' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['too_big']);
  });
});
