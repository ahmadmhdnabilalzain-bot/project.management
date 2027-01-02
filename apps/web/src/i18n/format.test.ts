import { describe, expect, it } from 'vitest';
import { createFormatters, DEFAULT_DIGIT_SYSTEM, localeTag } from './format';

describe('an Arabic date with its time', () => {
  it('may part before the time, and keeps the date whole', () => {
    const shown = createFormatters({ language: 'ar' }).dateTime(Date.UTC(2027, 0, 2, 9, 18));

    // One ordinary space, before "في": the only place the line may part.
    expect(shown.split(' ')).toHaveLength(2);
    expect(shown).toContain(' في\u00a0');
  });
});

describe('localeTag', () => {
  it('builds_en_AE_and_ar_AE_tags_with_an_explicit_numbering_system', () => {
    expect(localeTag('en', 'latn')).toBe('en-AE-u-nu-latn');
    expect(localeTag('ar', 'arab')).toBe('ar-AE-u-nu-arab');
  });
});

describe('createFormatters', () => {
  it('defaults_to_latin_digits_in_both_languages', () => {
    expect(DEFAULT_DIGIT_SYSTEM).toBe('latn');
    for (const language of ['en', 'ar'] as const) {
      const text = createFormatters({ language }).number(1234567);
      expect(text).toMatch(/1\D?234\D?567/u);
      expect(text).not.toMatch(/[\u0660-\u0669]/u);
    }
  });

  it('uses_arabic_indic_digits_only_when_the_setting_asks_for_them', () => {
    const arabic = createFormatters({ language: 'ar', digits: 'arab' });
    expect(arabic.number(2026, { useGrouping: false })).toMatch(/^[\u0660-\u0669]{4}$/u);
  });

  it('formats_dates_in_uae_time_regardless_of_the_machine_zone', () => {
    // 2026-03-01T21:30:00Z is already 2 March in Dubai (UTC+4, no DST), but still 1 March in UTC.
    const instant = Date.UTC(2026, 2, 1, 21, 30);
    const dubai = createFormatters({ language: 'en' }).date(instant);
    const utc = createFormatters({ language: 'en', timeZone: 'UTC' }).date(instant);
    expect(dubai).toContain('2');
    expect(dubai).not.toBe(utc);
  });

  it('exposes_the_locale_it_formats_with', () => {
    expect(createFormatters({ language: 'en' }).locale).toBe('en-AE-u-nu-latn');
  });
});

describe('a date with its time', () => {
  it('spells_the_month_out_in_arabic_as_a_date_alone_does', () => {
    const shown = createFormatters({ language: 'ar' }).dateTime(
      new Date('2026-12-23T06:01:00.000Z'),
    );
    expect(shown).toContain('ديسمبر');
    expect(shown).toContain('10:01');
  });
});

describe('a date stays on one line', () => {
  it.each(['en', 'ar'] as const)('holds its parts together in %s', (language) => {
    expect(createFormatters({ language }).date(Date.UTC(2026, 11, 29))).not.toMatch(/ /);
  });
});
