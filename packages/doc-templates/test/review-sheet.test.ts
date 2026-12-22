import { describe, expect, it } from 'vitest';
import {
  SAMPLE_REVIEW_SHEET_AR,
  SAMPLE_REVIEW_SHEET_EN,
  SAMPLE_REVIEW_THEME_AR,
  SAMPLE_REVIEW_THEME_EN,
} from '../src/fixtures/review-sheet.js';
import {
  type ComposeRequest,
  pageText,
  REVIEW_CODES,
  reviewSheetV1,
  TemplateInputError,
} from '../src/index.js';
import { lintPage } from './lint.js';

const english: ComposeRequest = {
  data: SAMPLE_REVIEW_SHEET_EN,
  theme: SAMPLE_REVIEW_THEME_EN,
  locale: 'en',
};
const arabic: ComposeRequest = {
  data: SAMPLE_REVIEW_SHEET_AR,
  theme: SAMPLE_REVIEW_THEME_AR,
  locale: 'ar',
};

const withData = (patch: object): ComposeRequest => ({
  ...english,
  data: { ...SAMPLE_REVIEW_SHEET_EN, ...patch },
});
const withOutcome = (outcome: (typeof REVIEW_CODES)[number]): ComposeRequest =>
  withData({ review: { ...SAMPLE_REVIEW_SHEET_EN.review, outcome } });

function issuesOf(request: ComposeRequest): string[] {
  try {
    reviewSheetV1.compose(request);
  } catch (error) {
    if (error instanceof TemplateInputError) return error.issues.map((issue) => issue.path);
    throw error;
  }
  return [];
}

/** What a reader reads, without the key that lists every code. */
const reading = (html: string): string =>
  pageText(html.replace(/<dl class="legend">[\s\S]*?<\/dl>/, '')).replace(/\s+/g, ' ');

const png = (): Uint8Array => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, 300);
  new DataView(bytes.buffer).setUint32(20, 300);
  return bytes;
};

describe('review sheet v1 output', () => {
  it.each([
    ['en', english],
    ['ar', arabic],
  ])('matches_the_golden_page_in_%s', async (locale, request) => {
    const { indexHtml } = reviewSheetV1.compose(request);
    await expect(indexHtml).toMatchFileSnapshot(`golden/review-sheet-v1.${locale}.html.snap`);
    expect(lintPage(indexHtml)).toEqual([]);
  });

  it('has_exactly_one_table_so_that_one_header_repeats', () => {
    expect(reviewSheetV1.compose(english).indexHtml.match(/<thead>/g)).toHaveLength(1);
  });

  it('leaves_an_empty_marked_place_for_the_electronic_signature', () => {
    const { indexHtml } = reviewSheetV1.compose(english);
    expect(indexHtml).toMatch(/data-slot="electronic-signature"/);
    expect(reading(indexHtml)).not.toMatch(/digitally signed|certified|qualified/i);
    expect(reading(indexHtml)).toContain('SUB-FC-MAS-016 · 1 · B Approved with comments');
  });

  it('keys_each_comment_row_by_a_printed_number', () => {
    const bundle = reviewSheetV1.compose(english);
    expect(bundle.tableRowKeys).toEqual(['C-001', 'C-002']);
    expect(bundle.indexHtml).toContain('<bdi dir="ltr">C-001</bdi>');
    expect(bundle.footer.reference).toBe('LHT · SUB-FC-MAS-016 · Rev 1');
    expect(reviewSheetV1.compose(arabic).footer.reference).toBe('LHT · SUB-FC-MAS-016 · الإصدار 1');
  });

  it('says_so_when_there_is_no_comment', () => {
    const bundle = reviewSheetV1.compose(
      withData({ comments: [], review: { ...SAMPLE_REVIEW_SHEET_EN.review, outcome: 'approved' } }),
    );
    expect(bundle.indexHtml).not.toContain('<table');
    expect(reading(bundle.indexHtml)).toContain('No comments were recorded.');
  });
});

describe('what the stamp claims', () => {
  it.each([
    ['approved', 'A', 'Work and ordering may proceed.'],
    ['approved_with_comments', 'B', 'Comments must be incorporated and acknowledged'],
    ['revise_and_resubmit', 'C', 'Work and ordering must not proceed.'],
    ['rejected', 'D', 'Work and ordering must not proceed.'],
  ] as const)('states_what_%s_means', (outcome, letter, condition) => {
    const { indexHtml } = reviewSheetV1.compose(withOutcome(outcome));
    expect(indexHtml).toContain(`data-outcome="${outcome}"`);
    expect(indexHtml).toContain(`<p class="letter"><bdi dir="ltr">${letter}</bdi></p>`);
    expect(reading(indexHtml)).toContain(condition);
  });

  it('never_reads_as_plainly_approved_with_comments', () => {
    const text = reading(reviewSheetV1.compose(english).indexHtml);
    expect(text.match(/approved(?! with comments)/gi)).toBeNull();
  });

  it.each(['revise_and_resubmit', 'rejected'] as const)(
    'never_says_approved_on_a_%s_sheet',
    (outcome) => {
      expect(reading(reviewSheetV1.compose(withOutcome(outcome)).indexHtml)).not.toMatch(/approv/i);
    },
  );

  it('uses_the_project_letter_and_label_and_keeps_the_meaning', () => {
    const reviewCodes = Object.fromEntries(
      REVIEW_CODES.map((code, i) => [code, { letter: `${i + 1}`, label: `Status ${i + 1}` }]),
    );
    const text = reading(reviewSheetV1.compose(withData({ reviewCodes })).indexHtml);
    expect(text).toContain('Status 2');
    expect(text).toContain('Work and ordering may proceed.');
  });

  it('adds_resubmit_for_record_only_where_the_contract_asks', () => {
    const review = { ...SAMPLE_REVIEW_SHEET_EN.review, resubmitForRecord: true };
    expect(reading(reviewSheetV1.compose(withData({ review })).indexHtml)).toContain(
      'Resubmit for record',
    );
    expect(issuesOf(withData({ review: { ...review, outcome: 'rejected' } }))).toContain(
      'data.review.resubmitForRecord',
    );
  });
});

describe('the stamp', () => {
  const waiver =
    'This review does not relieve the contractor of its responsibilities under the contract, ' +
    'and does not accept any deviation that was not declared.';

  it.each(REVIEW_CODES)('keeps_the_contractor_responsible_on_%s', (outcome) => {
    expect(reading(reviewSheetV1.compose(withOutcome(outcome)).indexHtml)).toContain(waiver);
  });

  it('says_the_same_in_arabic', () => {
    expect(reading(reviewSheetV1.compose(arabic).indexHtml)).toContain('لا تعفي هذه المراجعة');
  });

  it('is_drawn_with_organisation_code_and_date_when_there_is_no_picture', () => {
    const { indexHtml } = reviewSheetV1.compose(english);
    const mark = /<div class="mark">([\s\S]*?)<\/div>/.exec(indexHtml)?.[1] ?? '';
    expect(pageText(mark).replace(/\s+/g, ' ').trim()).toBe(
      'Alder and Finch Architects Reviewed B 05 Mar 2026',
    );
  });

  it('uses_one_word_for_revision_in_arabic', () => {
    const text = reading(reviewSheetV1.compose(arabic).indexHtml);
    expect(text).toContain('الإصدار 1');
    expect(text).not.toMatch(/المراجعة 1|مراجعة جديدة/);
  });
});

describe('arabic text that opens with a drawing number', () => {
  it('is_still_laid_out_right_to_left', () => {
    const comments = [
      {
        text: 'ARC-RCP-210 يحتاج إلى تعديل',
        reference: 'ARC-RCP-210 الإصدار D',
        requiresAction: true,
      },
      { text: 'Check ARC-RCP-210.', requiresAction: false },
    ];
    const { indexHtml } = reviewSheetV1.compose({
      ...arabic,
      data: { ...SAMPLE_REVIEW_SHEET_AR, comments },
    });
    expect(indexHtml).toContain('<bdi dir="rtl">ARC-RCP-210 يحتاج إلى تعديل</bdi>');
    expect(indexHtml).toContain('<bdi dir="rtl">ARC-RCP-210 الإصدار D</bdi>');
    expect(indexHtml).toContain('<bdi dir="auto">Check ARC-RCP-210.</bdi>');
  });
});

describe('review sheet v1 input', () => {
  it('carries_no_money_and_no_unknown_field', () => {
    expect(issuesOf(withData({ contractSum: 1 }))).toEqual(['data']);
  });

  it('refuses_a_review_dated_before_the_submission', () => {
    const review = { ...SAMPLE_REVIEW_SHEET_EN.review, reviewedOn: '2020-01-01' };
    expect(issuesOf(withData({ review }))).toContain('data.review.reviewedOn');
  });

  it('draws_the_stamp_image_from_a_local_asset_in_place_of_the_drawn_stamp', () => {
    const stamp = { ...SAMPLE_REVIEW_SHEET_EN.stamp, image: png() };
    const bundle = reviewSheetV1.compose(withData({ stamp }));
    expect(bundle.assets.map(({ name }) => name)).toEqual(['stamp.png']);
    expect(bundle.indexHtml).toContain('src="stamp.png"');
    expect(bundle.indexHtml).not.toContain('class="mark"');
  });

  it('refuses_a_stamp_image_that_is_not_a_picture', () => {
    const stamp = { ...SAMPLE_REVIEW_SHEET_EN.stamp, image: new Uint8Array([1, 2, 3]) };
    expect(issuesOf(withData({ stamp }))).toContain('data.stamp.image');
  });

  it('leaves_out_the_cells_that_have_nothing_to_say', () => {
    const bare = reading(reviewSheetV1.compose(withData({ subcontractor: undefined })).indexHtml);
    expect(bare).not.toContain('Contract ref.');
    expect(bare).not.toContain('Subcontractor');
    const project = { ...SAMPLE_REVIEW_SHEET_EN.project, contractReference: 'LHT/MEP/01' };
    expect(reading(reviewSheetV1.compose(withData({ project })).indexHtml)).toContain(
      'Contract ref. LHT/MEP/01',
    );
  });

  it('estimates_more_pages_for_more_comments', () => {
    const comments = Array.from({ length: 80 }, () => ({
      text: 'Provide the ceiling void clearance.\nConfirm the power supply.',
      requiresAction: true,
    }));
    expect(reviewSheetV1.compose(english).estimatedPages).toBe(1);
    expect(reviewSheetV1.compose(withData({ comments })).estimatedPages).toBeGreaterThan(5);
  });
});
