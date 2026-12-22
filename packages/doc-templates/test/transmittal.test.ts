import { describe, expect, it } from 'vitest';
import {
  SAMPLE_THEME_AR,
  SAMPLE_THEME_EN,
  SAMPLE_TRANSMITTAL_AR,
  SAMPLE_TRANSMITTAL_EN,
} from '../src/fixtures/transmittal.js';
import { type ComposeRequest, MAX_ITEMS, TemplateInputError, transmittalV1 } from '../src/index.js';
import { TRANSMITTAL_MESSAGES } from '../src/templates/transmittal/v1/messages.js';
import { lintPage } from './lint.js';

const english: ComposeRequest = {
  data: SAMPLE_TRANSMITTAL_EN,
  theme: SAMPLE_THEME_EN,
  locale: 'en',
};
const arabic: ComposeRequest = {
  data: SAMPLE_TRANSMITTAL_AR,
  theme: SAMPLE_THEME_AR,
  locale: 'ar',
};

const withData = (patch: object): ComposeRequest => ({
  ...english,
  data: { ...SAMPLE_TRANSMITTAL_EN, ...patch },
});
const withTheme = (patch: object): ComposeRequest => ({
  ...english,
  theme: { ...SAMPLE_THEME_EN, ...patch },
});

function issuesOf(request: ComposeRequest): string[] {
  try {
    transmittalV1.compose(request);
  } catch (error) {
    if (error instanceof TemplateInputError) return error.issues.map((issue) => issue.path);
    throw error;
  }
  return [];
}

/** Smallest well-formed PNG header the inspector reads: signature, IHDR, width, height. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

describe('transmittal v1 output', () => {
  it.each([
    ['en', english],
    ['ar', arabic],
  ])('matches_the_golden_page_in_%s', async (locale, request) => {
    const bundle = transmittalV1.compose(request);
    await expect(bundle.indexHtml).toMatchFileSnapshot(`golden/transmittal-v1.${locale}.html.snap`);
  });

  it.each([
    ['en', english],
    ['ar', arabic],
  ])('passes_the_template_lint_in_%s', (_locale, request) => {
    const bundle = transmittalV1.compose(request);
    expect(lintPage(bundle.indexHtml)).toEqual([]);
  });

  it('marks_the_arabic_page_right_to_left', () => {
    expect(transmittalV1.compose(arabic).indexHtml).toContain('<html lang="ar" dir="rtl">');
  });

  it('keeps_identifiers_left_to_right_and_isolates_free_text', () => {
    const { indexHtml } = transmittalV1.compose(arabic);
    expect(indexHtml).toContain('<bdi dir="ltr">HGR-FRC-SD-ST-P1-0101</bdi>');
    expect(indexHtml).toContain('<bdi>ميريديان للاستشارات الهندسية</bdi>');
  });

  it('ticks_only_the_selected_purposes', () => {
    const { indexHtml } = transmittalV1.compose(english);
    expect(indexHtml.match(/class="checked"/g)).toHaveLength(1);
    expect(indexHtml).toContain('class="checked" data-purpose="for_construction"');
  });

  it('uses_latin_digits_in_arabic_unless_the_setting_says_otherwise', () => {
    const { indexHtml } = transmittalV1.compose(arabic);
    expect(indexHtml).toContain('17 مارس');
    expect(indexHtml).not.toMatch(/[٠-٩]/);
  });

  it('formats_every_number_it_formats_in_arabic_indic_digits_on_request', () => {
    const { indexHtml } = transmittalV1.compose({ ...arabic, digits: 'arab' });
    const body = indexHtml.slice(indexHtml.indexOf('<body>'));
    // Identifiers stay Latin (ADR-0017 D2) and typed text stays as it was typed.
    const formatted = body
      .replace(/<bdi[^>]*>.*?<\/bdi>/g, '')
      .replace(/<p dir="auto">.*?<\/p>/gs, '')
      .replace(/<[^>]*>/g, ' ');
    expect(formatted).not.toMatch(/[0-9]/);
    expect(formatted).toMatch(/[٠-٩]/);
    expect(indexHtml).toContain('counter(page, arabic-indic)');
  });

  it('gives_a_long_number_room_without_squeezing_the_letterhead', () => {
    const { indexHtml } = transmittalV1.compose(english);
    expect(indexHtml).toContain('grid-template-columns:minmax(0,1fr) fit-content(55%)');
  });

  it.each([
    [english, ['Approved', 'Approved with comments', 'Revise and resubmit', 'Rejected']],
    [arabic, ['معتمد', 'معتمد مع ملاحظات', 'يعدل ويعاد تقديمه', 'مرفوض']],
  ])('explains_every_status_code_in_a_legend', (input, meanings) => {
    const { indexHtml } = transmittalV1.compose(input);
    const legend = /<dl class="legend">.*?<\/dl>/s.exec(indexHtml)?.[0] ?? '';
    expect([...legend.matchAll(/<dd><bdi>(.*?)<\/bdi><\/dd>/g)].map((match) => match[1])).toEqual(
      meanings,
    );
    expect([...legend.matchAll(/<bdi dir="ltr">(.*?)<\/bdi>/g)].map((match) => match[1])).toEqual([
      'A',
      'B',
      'C',
      'D',
    ]);
  });

  const projectCodes = {
    approved: { letter: '1', label: 'Accepted' },
    approved_with_comments: { letter: '2', label: 'Accepted, comments to close' },
    revise_and_resubmit: { letter: '3', label: 'Send again' },
    rejected: { letter: '4', label: 'Not accepted' },
  };
  const row = { documentNumber: 'DOC-1', title: 'A drawing', revision: 'A', copies: 1 };

  it('explains_the_letters_and_labels_the_project_set', () => {
    const items = [{ ...row, statusCode: '2' }];
    const { indexHtml } = transmittalV1.compose(withData({ reviewCodes: projectCodes, items }));
    const legend = /<dl class="legend">.*?<\/dl>/s.exec(indexHtml)?.[0] ?? '';
    for (const { letter, label } of Object.values(projectCodes)) {
      expect(legend).toContain(`<bdi dir="ltr">${letter}</bdi><dd><bdi>${label}</bdi></dd>`);
    }
    expect(legend).not.toContain('Approved');
  });

  it('refuses_a_default_letter_the_project_does_not_use', () => {
    const items = [{ ...row, statusCode: 'A' }];
    expect(issuesOf(withData({ reviewCodes: projectCodes, items }))).toEqual([
      'data.items.0.statusCode',
    ]);
  });

  it('refuses_one_letter_for_two_codes', () => {
    const reviewCodes = { ...projectCodes, rejected: { letter: '1', label: 'Not accepted' } };
    expect(issuesOf(withData({ reviewCodes }))).toContain('data.reviewCodes');
  });

  it('prints_no_legend_when_no_row_carries_a_code', () => {
    const items = [{ documentNumber: 'DOC-1', title: 'A letter', revision: 'A', copies: 1 }];
    const { indexHtml } = transmittalV1.compose(withData({ items }));
    expect(indexHtml).not.toContain('class="legend"');
  });

  it('refuses_a_status_code_it_cannot_explain', () => {
    const items = [{ ...SAMPLE_TRANSMITTAL_EN.items[0], statusCode: 'S4' }];
    expect(issuesOf(withData({ items }))).toEqual(['data.items.0.statusCode']);
  });

  it('keeps_the_number_label_on_one_line', () => {
    const { indexHtml } = transmittalV1.compose(english);
    expect(indexHtml).toMatch(/\.identity \.label\{[^}]*white-space:nowrap/);
  });

  it('prints_the_footer_at_seven_points_or_more', () => {
    const { indexHtml } = transmittalV1.compose(english);
    const sizes = [...indexHtml.matchAll(/@bottom-[a-z]+\{[^}]*font-size:([0-9.]+)(pt|px)/g)];
    expect(sizes).toHaveLength(2);
    for (const [, size, unit] of sizes) {
      expect(Number(size) * (unit === 'px' ? 0.75 : 1)).toBeGreaterThanOrEqual(7);
    }
  });

  it('formats_numbers_and_dates_in_arabic_indic_digits_on_request', () => {
    const { indexHtml } = transmittalV1.compose({ ...arabic, digits: 'arab' });
    expect(indexHtml).toContain('١٧');
    expect(indexHtml).toContain('<bdi dir="ltr">MEC-TR-000148</bdi>');
  });

  it('prints_a_dash_for_what_a_minimal_transmittal_leaves_out', () => {
    const { issueDate, transmittalNumber, subject, method, purposes, issuedBy, project, from, to } =
      SAMPLE_TRANSMITTAL_EN;
    const { indexHtml } = transmittalV1.compose({
      ...english,
      data: {
        issueDate,
        transmittalNumber,
        subject,
        method,
        purposes,
        issuedBy,
        project: { name: project.name, code: project.code },
        from: { organisation: from.organisation },
        to: { organisation: to.organisation },
        items: [{ documentNumber: 'DOC-1', title: 'Method statement', revision: '0', copies: 1 }],
      },
    });
    expect(indexHtml.match(/<bdi dir="ltr">—<\/bdi>/g)).toHaveLength(2);
    expect(indexHtml).not.toContain('class="remarks"');
    expect(indexHtml).not.toContain('Copy to');
  });

  it('declares_a_money_free_record_archived_as_pdfa', () => {
    expect(transmittalV1.manifest).toMatchObject({
      audience: 'record',
      commercialScope: 'none',
      archivalProfile: 'pdfa-2u',
    });
  });

  it('lists_every_free_text_value_for_the_glyph_check', () => {
    const { textFields } = transmittalV1.compose(english);
    expect(textFields['data.items.0.title']).toBe(SAMPLE_TRANSMITTAL_EN.items[0]?.title);
    expect(textFields['theme.organisation']).toBe('Meridian Engineering Consultants');
  });

  it('has_no_latin_words_in_the_arabic_catalogue', () => {
    const strings = JSON.stringify(TRANSMITTAL_MESSAGES.ar, (_key, value: unknown) => value);
    const values = [...strings.matchAll(/:"([^"]*)"/g)].map((match) => match[1] ?? '');
    expect(values.length).toBeGreaterThan(30);
    expect(values.filter((value) => /[A-Za-z]/.test(value))).toEqual([]);
  });
});

describe('transmittal v1 hostile input', () => {
  it('prints_markup_as_text_and_adds_no_element', () => {
    const attack = '<img src=http://attacker.invalid/x><script>alert(1)</script>';
    const { indexHtml } = transmittalV1.compose(
      withData({ subject: attack, remarks: '</p><style>body{display:none}</style>' }),
    );
    expect(indexHtml).toContain('&lt;img src=http://attacker.invalid/x&gt;');
    expect(indexHtml).not.toContain('<img src=http');
    expect(indexHtml).not.toContain('<script');
    expect(indexHtml.match(/<style>/g)).toHaveLength(1);
    expect(lintPage(indexHtml)).toEqual([]);
  });

  it.each([
    ['a css value', 'red;}body{display:none'],
    ['a url', 'url(http://attacker.invalid)'],
    ['a colour too light to read', '#ffee00'],
  ])('refuses_%s_as_the_accent', (_name, accent) => {
    expect(issuesOf(withTheme({ accent }))).toEqual(['theme.accent']);
  });

  it.each([
    ['a URL string', 'http://169.254.169.254/latest/meta-data'],
    ['a file path', 'file:///etc/passwd'],
    ['SVG bytes', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a huge bitmap', png(60_000, 60_000)],
    ['an oversized file', new Uint8Array(600 * 1024)],
  ])('refuses_%s_as_the_logo', (_name, logo) => {
    expect(issuesOf(withTheme({ logo }))).toContain('theme.logo');
  });

  it('accepts_a_small_png_logo_and_refers_to_it_by_file_name', () => {
    const logo = png(400, 120);
    const bundle = transmittalV1.compose(withTheme({ logo }));
    expect(bundle.assets).toEqual([{ name: 'logo.png', bytes: logo }]);
    expect(bundle.indexHtml).toContain('<img src="logo.png" alt=""/>');
  });

  it('reads_the_size_of_a_jpeg_logo', () => {
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20,
      0x00, 0x40, 0x01, 0x01, 0x11, 0x00,
    ]);
    expect(transmittalV1.compose(withTheme({ logo: jpeg })).assets[0]?.name).toBe('logo.jpg');
  });

  it.each([
    ['a bidirectional override', 'invoice \u202Egpj.exe'],
    ['a control character', 'line\u0000break'],
    ['a lone surrogate', 'bad \ud800 text'],
    ['a newline in a single-line field', 'first\nsecond'],
    ['very long text', 'x'.repeat(10_000)],
  ])('refuses_%s_in_the_subject', (_name, subject) => {
    expect(issuesOf(withData({ subject }))).toEqual(['data.subject']);
  });

  it.each([
    ['a right-to-left mark', '\u200F'],
    ['an Arabic letter mark', '\u061C'],
  ])('refuses_%s_in_text_without_right_to_left_letters', (_name, mark) => {
    const subject = `AED 1,234,567 ${mark}- A12-B7 (rev 3)`;
    expect(issuesOf(withData({ subject }))).toEqual(['data.subject']);
    expect(issuesOf(withData({ remarks: `12 ${mark}- 14` }))).toEqual(['data.remarks']);
    expect(issuesOf(withData({ subject: `القيمة ${mark}- 500` }))).toEqual([]);
  });

  it('refuses_a_token_that_is_not_latin', () => {
    expect(issuesOf(withData({ transmittalNumber: 'TR-<b>' }))).toEqual(['data.transmittalNumber']);
  });

  it('bounds_the_number_of_items', () => {
    const items = Array.from({ length: MAX_ITEMS + 1 }, () => SAMPLE_TRANSMITTAL_EN.items[0]);
    expect(issuesOf(withData({ items }))).toEqual(['data.items']);
  });

  it('refuses_an_extra_money_field', () => {
    expect(issuesOf(withData({ contractValue: 1_000_000 }))).toEqual(['data']);
  });

  it('refuses_a_response_date_before_the_issue_date', () => {
    expect(issuesOf(withData({ responseRequiredBy: '2026-03-01' }))).toEqual([
      'data.responseRequiredBy',
    ]);
  });

  it('keeps_field_values_out_of_the_error', () => {
    expect(() => transmittalV1.compose(withData({ subject: 'secret\u0000value' }))).toThrow(
      /^Invalid input for template transmittal: data\.subject$/,
    );
  });
});

describe('the size of a long sheet', () => {
  const rows = (count: number, title: string) =>
    Array.from({ length: count }, (_, i) => ({
      documentNumber: `HGR-FRC-SD-ST-${i}`,
      title,
      revision: 'A',
      copies: 1,
    }));
  const estimateOf = (items: object[]): number =>
    transmittalV1.compose(withData({ items })).estimatedPages;

  it('estimates_the_pages_before_anything_is_rendered', () => {
    expect(estimateOf(rows(3, 'A slab'))).toBe(1);
    expect(estimateOf(rows(500, 'A slab'))).toBeLessThanOrEqual(50);
    expect(estimateOf(rows(500, 'layout '.repeat(34).trim()))).toBeGreaterThan(50);
  });

  it('keeps_a_row_number_on_one_line', () => {
    expect(transmittalV1.compose(withData({})).indexHtml).toContain(
      'td:first-child{white-space:nowrap',
    );
  });
});
