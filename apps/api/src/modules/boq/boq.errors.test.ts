import { describe, expect, it } from 'vitest';
import { redactedPriceError } from './boq.errors.js';

/** The shape of a failed statement: the wrapper names the parameters, the cause has the code. */
const failed = (code: string, said = 'value 987654321') =>
  Object.assign(new Error('Failed query: insert … params: 987654321'), {
    cause: Object.assign(new Error(said), { code, detail: '987654321' }),
  });

describe('a failed statement on a price', () => {
  it('keeps the code of the database and nothing the statement held', () => {
    const error = redactedPriceError(failed('23514'));

    expect(error.message).toBe('A price could not be stored (23514).');
    expect(JSON.stringify([error.message, error.stack, Object.entries(error)])).not.toContain(
      '987654321',
    );
    expect(error.cause).toBeUndefined();
  });

  it('says that it is not allowed when row security refused it', () => {
    const refused = failed('42501', 'new row violates row-level security policy for table "x"');

    expect(redactedPriceError(refused)).toMatchObject({ status: 403 });
    // A missing privilege is a fault of the installation and stays one.
    expect(redactedPriceError(failed('42501', 'permission denied'))).not.toHaveProperty('status');
  });
});
