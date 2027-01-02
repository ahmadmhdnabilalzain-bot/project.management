import { describe, expect, it } from 'vitest';
import { SAMPLE_THEME_EN } from '../src/fixtures/transmittal.js';
import { type ComposeRequest, tableExportV1, TemplateInputError } from '../src/index.js';
import { lintPage } from './lint.js';

const data = {
  title: 'Requests for information',
  projectName: 'Harbour Gate Residences',
  generatedOn: '2026-12-23',
  generatedBy: 'Sample Person',
  columns: [
    { header: 'Number', kind: 'token' },
    { header: 'Subject', kind: 'text' },
    { header: 'Answer due', kind: 'date' },
    { header: 'Rows', kind: 'integer' },
  ],
  rows: [['HGR-RFI-0001', 'Slab <level> & "finish"', '2026-12-30', '1200']],
};
const request = (patch: object = {}, locale: 'en' | 'ar' = 'en'): ComposeRequest => ({
  data: { ...data, ...patch },
  theme: SAMPLE_THEME_EN,
  locale,
});
const html = (patch: object = {}, locale: 'en' | 'ar' = 'en') =>
  tableExportV1.compose(request(patch, locale)).indexHtml;

describe('table export v1', () => {
  it.each(['en', 'ar'] as const)('passes_the_template_lint_in_%s', (locale) => {
    expect(lintPage(html({}, locale))).toEqual([]);
  });

  it('marks_the_arabic_page_right_to_left', () => {
    expect(html({}, 'ar')).toContain('<html lang="ar" dir="rtl">');
  });

  it('escapes_what_a_record_says', () => {
    expect(html()).toContain('Slab &lt;level&gt; &amp; &quot;finish&quot;');
  });

  it('formats_dates_and_numbers_and_shows_a_dash_for_nothing', () => {
    const page = html({ rows: [[null, '', '2026-12-30', '1200']] });
    expect(page).toContain('30 Dec 2026');
    expect(page).toContain('1,200');
    expect(page.match(/>–</g)).toHaveLength(2);
  });

  it('says_so_when_the_list_is_empty', () => {
    const page = html({ rows: [] });
    expect(page).toContain('No records.');
    expect(page).not.toContain('<table');
  });

  it('cleans_a_stray_control_or_direction_character_instead_of_failing', () => {
    const page = html({ rows: [['A‮1', 'one\ttwo\nthree', null, '1']] });
    expect(page).toContain('A1');
    expect(page).toContain('one two three');
    expect(page).not.toContain('‮');
  });

  it('refuses_a_row_with_another_number_of_cells', () => {
    expect(() => tableExportV1.compose(request({ rows: [['only one']] }))).toThrow(
      TemplateInputError,
    );
  });
});
