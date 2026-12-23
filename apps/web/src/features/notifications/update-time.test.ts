import { describe, expect, it } from 'vitest';
import { updateTime } from './update-time';

const EN = 'en-AE-u-nu-latn';
const AR = 'ar-AE-u-nu-latn';
/** 22 December 2026, 14:00 in Dubai. */
const NOW = new Date('2026-12-22T10:00:00Z');
const at = (iso: string, locale = EN) => updateTime(new Date(iso), NOW, locale);

describe('updateTime', () => {
  it('says_now_within_a_minute_and_minutes_within_the_hour', () => {
    expect(at('2026-12-22T09:59:30Z')).toBe('Now');
    expect(at('2026-12-22T09:20:00Z')).toBe('40 minutes ago');
  });

  it('takes_today_and_yesterday_from_the_day_in_dubai_not_in_utc', () => {
    expect(at('2026-12-22T03:00:00Z')).toMatch(/^Today, 7:00\s?am$/i);
    // 21:00 UTC on the 21st is already the 22nd on site.
    expect(at('2026-12-21T21:00:00Z')).toMatch(/^Today, 1:00\s?am$/i);
    expect(at('2026-12-21T13:40:00Z')).toMatch(/^Yesterday, 5:40\s?pm$/i);
  });

  it('gives_the_date_before_yesterday', () => {
    expect(at('2026-12-19T06:00:00Z')).toMatch(/19 Dec 2026/);
    expect(at('2026-12-19T06:00:00Z', AR)).toContain('ديسمبر');
  });

  it('uses_the_arabic_plural_of_the_minutes', () => {
    expect(at('2026-12-22T09:58:00Z', AR)).toBe('قبل دقيقتين');
    expect(at('2026-12-22T09:55:00Z', AR)).toContain('دقائق');
  });
});
