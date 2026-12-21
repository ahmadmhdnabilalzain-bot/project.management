import { describe, expect, it } from 'vitest';
import { addWorkingDays, createCalendar } from './calendar.js';
import { linearPlannedPpm, overrideCurvePpm, plannedPpmAt } from './planned-curves.js';
import { carryForwardFinish, forecastDate } from './schedule.js';

const calendar = createCalendar({ nonWorkingWeekdays: [0, 6], holidays: [] });
const points = [{ date: '2026-03-02', ppm: 7 }];
const inputInvalid = expect.objectContaining({ code: 'PROGRESS_INPUT_INVALID' }) as Error;

// An instant, an impossible date, free text and an empty string. A string comparison answers all of
// them, so every public function must parse its dates before it compares or returns them.
describe.each(['2026-03-13T20:30:00Z', '2026-13-45', '2026-02-30', 'garbage', ''])(
  'the malformed date "%s"',
  (bad) => {
    it.each<[string, () => unknown]>([
      ['linearPlannedPpm asOf', () => linearPlannedPpm(calendar, '2026-03-02', '2026-03-13', bad)],
      ['linearPlannedPpm start', () => linearPlannedPpm(calendar, bad, '2026-03-13', '2026-03-03')],
      [
        'linearPlannedPpm finish',
        () => linearPlannedPpm(calendar, '2026-03-02', bad, '2026-03-03'),
      ],
      ['overrideCurvePpm asOf', () => overrideCurvePpm(points, bad)],
      ['plannedPpmAt asOf', () => plannedPpmAt({ kind: 'override', points }, calendar, bad)],
      ['addWorkingDays date, no days to add', () => addWorkingDays(calendar, bad, 0)],
      ['carryForwardFinish finish, no lag', () => carryForwardFinish(calendar, bad, 0)],
      ['forecastDate dataDate, no forecast', () => forecastDate(bad, { kind: 'none' })],
    ])('is refused by %s', (_name, call) => {
      expect(call).toThrow(inputInvalid);
    });
  },
);

// Each call returns early on the string comparison, so only the parse of that one argument can
// refuse it: the start before the asOf, then the finish before the asOf.
describe('linearPlannedPpm with an impossible date that would otherwise return early', () => {
  it('refuses the plannedStart', () => {
    expect(() => linearPlannedPpm(calendar, '2026-02-30', '2026-03-13', '2026-02-01')).toThrow(
      inputInvalid,
    );
  });

  it('refuses the plannedFinish', () => {
    expect(() => linearPlannedPpm(calendar, '2026-03-02', '2026-04-31', '2026-05-04')).toThrow(
      inputInvalid,
    );
  });
});
