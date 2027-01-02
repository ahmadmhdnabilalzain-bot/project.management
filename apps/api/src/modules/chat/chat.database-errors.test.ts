import { describe, expect, it } from 'vitest';
import { asChatAnswer } from './chat.database-errors.js';

const duplicate = (constraint: string) =>
  Object.assign(new Error('duplicate key'), { code: '23505', constraint });

describe('two people adding the same person in the same moment', () => {
  // A person has one row for each seat, and only one of them present: either index may speak.
  it.each(['chat_member_pk', 'chat_member_present_uq'])(
    'answers a conflict when %s refuses the second',
    async (constraint) => {
      await expect(asChatAnswer(() => Promise.reject(duplicate(constraint)))).rejects.toMatchObject(
        { status: 409 },
      );
    },
  );
});
