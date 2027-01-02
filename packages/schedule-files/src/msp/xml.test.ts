import { describe, expect, it } from 'vitest';
import { splices } from './xml.js';

describe('changes applied in one pass', () => {
  it('writes an insertion before the replacement that starts at the same place', () => {
    const text = '<p><Calendars/></p>';
    const replace = { from: 3, to: 15, insert: '<Calendars>x</Calendars>' };
    const insert = { from: 3, to: 3, insert: '<StatusDate/>' };

    const expected = '<p><StatusDate/><Calendars>x</Calendars></p>';
    expect(splices(text, [replace, insert])).toBe(expected);
    expect(splices(text, [insert, replace])).toBe(expected);
  });
});
