/** What is logged of a failed statement that carried an amount: its SQLSTATE and nothing else. */
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { redactedAmountError } from './payment-claim.errors.js';

const AMOUNT = 987_654_321_377;
const driver = Object.assign(new Error(`Failing row contains (${String(AMOUNT)}).`), {
  code: '23514',
});

describe('a failed statement with an amount', () => {
  it.each([
    ['as Drizzle wraps it', new DrizzleQueryError('insert', [AMOUNT], driver)],
    ['as the driver throws it', driver],
  ])('is logged by its SQLSTATE alone, %s', (_form, error) => {
    const redacted = redactedAmountError(error);

    expect(redacted.message).toBe('The claim amount could not be stored (23514).');
    expect(redacted.cause).toBeUndefined();
  });
});
