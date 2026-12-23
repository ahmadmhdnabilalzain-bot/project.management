import dailySeed from 'demo-seed:29-provisional-daily-reports.yaml';
import { describe, expect, it } from 'vitest';
import { dayFrom } from '../../seed';
import type { DailySeed } from '../data';
import { isSiteDay, reportsAt, siteDayOffset } from './calendar';

const seed = (dailySeed as { provisional_daily_reports: DailySeed }).provisional_daily_reports;
const reports = (today: string, time: string) => reportsAt(seed, { today, time }, new Map(), []);

describe('the site calendar', () => {
  it('never_dates_a_report_on_a_Sunday_or_on_1_January_whatever_day_the_demo_opens', () => {
    for (let ahead = 0; ahead < 14; ahead += 1) {
      const today = dayFrom('2026-12-24', ahead);
      const dates = reports(today, '18:00').map((r) => r.date);
      expect(dates.filter((date) => !isSiteDay(date))).toEqual([]);
      expect(new Set(dates).size).toBe(dates.length);
      expect(dates).toHaveLength(isSiteDay(today) ? 31 : 30);
    }
  });

  it('shows_todays_report_as_being_written_until_the_working_day_ends', () => {
    expect(reports('2026-12-24', '16:59').at(-1)?.status).toBe('drafting');
    expect(reports('2026-12-24', '17:00').at(-1)?.status).toBe('submitted');
  });

  it('counts_working_days_back_over_a_Sunday', () => {
    // 28 December 2026 is a Monday: the working day before it is Saturday.
    expect(siteDayOffset('2026-12-28', 1)).toBe(-2);
  });
});
