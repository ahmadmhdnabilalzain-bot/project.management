import { describe, expect, it } from 'vitest';
import { CalendarUsageError, parseCalendarArguments } from './calendar-command.js';

const names = ['--name-en', 'National Day', '--name-ar', 'اليوم الوطني'];

describe('calendar command arguments', () => {
  it('reads a change as a dry run unless --execute is given', () => {
    const args = ['add-holiday', '--date', '2027-12-02', ...names];

    expect(parseCalendarArguments(args)).toEqual({
      kind: 'change',
      execute: false,
      change: {
        kind: 'add-holiday',
        date: '2027-12-02',
        nameEn: 'National Day',
        nameAr: 'اليوم الوطني',
        announced: false,
      },
    });
    expect(parseCalendarArguments([...args, '--execute'])).toMatchObject({ execute: true });
  });

  it.each([
    ['6,7', [6, 7]],
    ['5', [5]],
    ['none', []],
  ])('reads the weekend %s', (days, expected) => {
    expect(parseCalendarArguments(['set-weekend', '--days', days])).toMatchObject({
      change: { days: expected },
    });
  });

  it.each([
    ['no verb', []],
    ['an unknown verb', ['clear']],
    ['a week with no working day', ['set-weekend', '--days', '1,2,3,4,5,6,7']],
    ['a repeated day', ['set-weekend', '--days', '6,6']],
    ['an unknown day', ['set-weekend', '--days', '8']],
    ['no days', ['set-weekend']],
    ['a date that does not exist', ['remove-holiday', '--date', '2027-02-30']],
    ['no Arabic name', ['add-holiday', '--date', '2027-12-02', '--name-en', 'National Day']],
    ['a flag of another verb', ['remove-holiday', '--date', '2027-12-02', '--announced']],
    ['--execute on list', ['list', '--execute']],
  ])('refuses %s', (_label, args) => {
    expect(() => parseCalendarArguments(args)).toThrow(CalendarUsageError);
  });
});
