import { describe, expect, it, vi } from 'vitest';
import { mutedInMail } from './mail-delivery.repository.js';

describe('the mutes of a class', () => {
  it('asks for at most 1000 people at a time, which is what the database takes', async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ user_id: 'first' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ user_id: 'last' }] });
    const userIds = Array.from({ length: 2001 }, (_, index) => `user-${String(index)}`);

    const muted = await mutedInMail({ execute } as never, userIds, 'deadline');

    expect(execute).toHaveBeenCalledTimes(3);
    expect([...muted]).toEqual(['first', 'last']);
  });
});
