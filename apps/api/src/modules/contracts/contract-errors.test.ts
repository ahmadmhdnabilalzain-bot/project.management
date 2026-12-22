import { describe, expect, it } from 'vitest';
import { atCommit, toContractError } from './contract-errors.js';

const database = (fields: object): Error => Object.assign(new Error('database'), fields);
const commit = (error: Error) => atCommit(() => Promise.reject(error));

describe('a refusal raised at COMMIT', () => {
  it('is typed when a contract hint or constraint names it', async () => {
    const error = database({ code: '23514', hint: 'CONTRACT_PARTIES_REQUIRED' });
    await expect(commit(error)).rejects.toMatchObject({ code: 'CONTRACT_PARTIES_REQUIRED' });
  });

  // It reaches the filter as it is, which logs it as an error and answers 500.
  it.each(['42501', '23505', '40001'])('passes %s through untouched', async (code) => {
    const error = database({ code });
    await expect(commit(error)).rejects.toBe(error);
  });

  it('while a statement that row security refuses is a 403', () => {
    expect(toContractError(database({ code: '42501' }))).toMatchObject({ status: 403 });
  });
});
