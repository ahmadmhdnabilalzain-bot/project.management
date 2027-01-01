import { describe, expect, it } from 'vitest';
import { checkSlots } from './check-slots.js';

describe('the turns of the file checks', () => {
  it('ask a caller to come back once one works and eight wait', async () => {
    const slots = checkSlots();
    const held = Promise.withResolvers<null>();
    const signal = new AbortController().signal;
    const taken = Array.from({ length: 9 }, () => slots.run(signal, () => held.promise));

    await expect(slots.run(signal, () => held.promise)).rejects.toMatchObject({ status: 503 });

    held.resolve(null);
    await Promise.all(taken);
  });
});
