import { describe, expect, it } from 'vitest';
import { SAMPLE_THEME_EN } from '../src/fixtures/transmittal.js';
import { type ComposeRequest, meetingMinutesV1 } from '../src/index.js';
import { lintPage } from './lint.js';

const data = {
  reference: 'MOM-HGR-HC-PRG-0001',
  title: { en: 'Weekly progress meeting', ar: 'اجتماع المتابعة الأسبوعي' },
  projectName: 'Harbour Gate Residences',
  companyName: 'Sample Contracting',
  heldOn: '2027-01-05',
  issuedOn: '2027-01-06',
  approval: { name: 'Rami Haddad', on: '2027-01-07' },
  items: [
    {
      seq: 1,
      kind: 'action',
      decidedBy: null,
      contractual: true,
      textEn: 'Survey the <embeds> & report',
      textAr: 'مسح القطع المدفونة',
      action: {
        reference: 'ACT-HGR-HC-PRG-0001',
        company: { en: 'Sample Contracting', ar: null },
        person: 'Dina Karlsson',
        dueOn: '2027-01-12',
      },
    },
  ],
  attendees: [
    { company: { en: 'Sample Contracting', ar: null }, person: null, attendance: 'present' },
  ],
};
const request = (patch: object = {}, locale: 'en' | 'ar' = 'en'): ComposeRequest => ({
  data: { ...data, ...patch },
  theme: SAMPLE_THEME_EN,
  locale,
});
const html = (patch: object = {}, locale: 'en' | 'ar' = 'en') =>
  meetingMinutesV1.compose(request(patch, locale)).indexHtml;

describe('meeting minutes v1', () => {
  it.each(['en', 'ar'] as const)('passes_the_template_lint_in_%s', (locale) => {
    expect(lintPage(html({}, locale))).toEqual([]);
  });

  it.each(['en', 'ar'] as const)('prints_both_languages_in_the_%s_copy', (locale) => {
    const page = html({}, locale);
    expect(page).toContain('Minutes of meeting');
    expect(page).toContain('محضر اجتماع');
    expect(page).toContain('Survey the &lt;embeds&gt; &amp; report');
    expect(page).toContain('مسح القطع المدفونة');
  });

  it('marks_the_arabic_copy_right_to_left', () => {
    expect(html({}, 'ar')).toContain('<html lang="ar" dir="rtl">');
  });

  it('says_who_approved_and_when', () => {
    const page = html();
    expect(page).toContain('Rami Haddad');
    expect(page).toContain('7 Jan 2027');
    expect(page).not.toContain('Not approved yet.');
  });

  it('says_so_when_the_minutes_are_not_approved', () => {
    expect(html({ approval: null })).toContain('Not approved yet.');
  });

  it('keeps_who_decided_as_one_phrase_in_each_language', () => {
    const [item] = data.items;
    const page = html({
      items: [{ ...item, kind: 'decision', decidedBy: 'consultant', action: null }],
    });
    expect(page).toContain('Decision by the consultant');
    expect(page).toContain('قرار من الاستشاري');
  });

  it('cleans_a_stray_character_of_a_minute_instead_of_failing', () => {
    const [item] = data.items;
    const page = html({ items: [{ ...item, textEn: 'A‮1\tB', textAr: '' }] });
    expect(page).toContain('A1 B');
    expect(page).not.toContain('‮');
  });

  it('says_so_when_a_company_has_no_item', () => {
    expect(html({ items: [] })).toContain('No items for your company.');
  });
});
