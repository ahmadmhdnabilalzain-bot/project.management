import { moneyFreeText } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MoneyInTextError } from '../money-guard/money-in-text.error.js';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const schema = z.object({
  title: moneyFreeText(z.string().trim().min(1).max(200)),
  count: z.number().int(),
  nested: z.object({ note: moneyFreeText(z.string().max(200)) }).optional(),
});
const pipe = new ZodValidationPipe(schema);

const thrown = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('ZodValidationPipe and the money guard', () => {
  it('returns the parsed value for a clean body', () => {
    expect(pipe.transform({ title: ' Level 10 ', count: 2 })).toEqual({
      title: 'Level 10',
      count: 2,
    });
  });

  it('answers 422 MONEY_IN_TEXT with the field path when the only problem is an amount', () => {
    const error = thrown(() => pipe.transform({ title: 'AED 450', count: 2 }));
    expect(error).toBeInstanceOf(MoneyInTextError);
    expect((error as MoneyInTextError).clientParams).toEqual({ field: 'title' });
    expect((error as MoneyInTextError).status).toBe(422);
  });

  it('names a nested field by its dotted path', () => {
    const error = thrown(() => pipe.transform({ title: 'ok', count: 1, nested: { note: '$5' } }));
    expect((error as MoneyInTextError).clientParams).toEqual({ field: 'nested.note' });
  });

  it('answers 400 VALIDATION_FAILED when the shape is wrong, even with an amount present', () => {
    const error = thrown(() => pipe.transform({ title: 'AED 450', count: 'two' }));
    expect(error).toBeInstanceOf(RequestValidationError);
  });

  it('refuses the amount before any state change: the pipe throws, it never returns', () => {
    expect(() => pipe.transform({ title: '5000 dirhams', count: 1 })).toThrow(MoneyInTextError);
  });
});
