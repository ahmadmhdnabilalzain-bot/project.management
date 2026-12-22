import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { decodeMeetingCursor, encodeMeetingCursor, pageOf } from './meeting-cursor.js';

const position = (hour: number) => ({
  scheduledAt: new Date(Date.UTC(2030, 0, 1, hour)),
  id: `00000000-0000-4000-8000-${String(hour).padStart(12, '0')}`,
});

describe('meeting cursor', () => {
  it('reads_back_what_it_wrote', () => {
    expect(decodeMeetingCursor(encodeMeetingCursor(position(9)))).toEqual(position(9));
    expect(decodeMeetingCursor(undefined)).toBeUndefined();
  });

  it.each(['', 'x', Buffer.from('v1:12:not-an-id').toString('base64url')])(
    'refuses_%j_as_the_callers_mistake',
    (cursor) => {
      expect(() => decodeMeetingCursor(cursor)).toThrow(RequestValidationError);
    },
  );

  it('offers_a_next_page_only_when_a_row_is_left', () => {
    const rows = [position(1), position(2), position(3)];
    const first = pageOf(rows, 2, (row) => row);
    expect(first.items).toEqual(rows.slice(0, 2));
    expect(decodeMeetingCursor(first.nextCursor ?? undefined)).toEqual(position(2));
    expect(pageOf(rows, 3, (row) => row).nextCursor).toBeNull();
  });
});

it('refuses_a_time_the_database_cannot_hold', () => {
  const forged = Buffer.from('v1:999999999999999:aaaaaaaa-0000-4000-8000-000000000001');
  expect(() => decodeMeetingCursor(forged.toString('base64url'))).toThrow(RequestValidationError);
});
