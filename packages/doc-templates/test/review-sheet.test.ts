import { describe, expect, it } from 'vitest';
import {
  SAMPLE_REVIEW_SHEET_AR,
  SAMPLE_REVIEW_SHEET_EN,
  SAMPLE_REVIEW_THEME_AR,
  SAMPLE_REVIEW_THEME_EN,
} from '../src/fixtures/review-sheet.js';
import {
  type ComposeRequest,
  MAX_COMMENTS,
  pageText,
  REVIEW_CODES,
  reviewSheetV1,
  TemplateInputError,
} from '../src/index.js';
import { lintPage } from './lint.js';
import { bytes, END, header, pixels, png } from './png.js';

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
type Outcome = (typeof REVIEW_CODES)[number];

/** Comments as the code allows them: module 02 R-25 and the sheet's own rules. */
const commentsFor = (outcome: Outcome) =>
  SAMPLE_REVIEW_SHEET_EN.comments.map((comment) => ({
    ...comment,
    requiresAction: outcome !== 'approved',
  }));

const withOutcome = (outcome: Outcome, review: object = {}): ComposeRequest =>
  withData({
    review: { ...SAMPLE_REVIEW_SHEET_EN.review, outcome, ...review },
    comments: commentsFor(outcome),
  });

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

describe('the direction of a comment', () => {
  const ENGLISH = 'Revise the exit sign to read مخرج (EXIT) per DCD clause 4.2.';
  const ARABIC = 'ARC-RCP-210 يحتاج إلى تعديل منسوب السقف';

  /** The direction of the comment's own isolate, and the text inside it. */
  function directionOf(request: ComposeRequest, text: string): string | undefined {
    const comments = [{ text, requiresAction: true }];
    const data = { ...(request.data as object), comments };
    const { indexHtml } = reviewSheetV1.compose({ ...request, data });
    const cell = /<p class="text">([\s\S]*?)<\/p>/.exec(indexHtml)?.[1] ?? '';
    // The package's own tag reader; it leaves a space where each tag was.
    const bare = (value: string): string => value.replace(/\s+/g, '');
    expect(bare(pageText(cell))).toBe(bare(text));
    return /^<bdi dir="(ltr|rtl)">/.exec(cell)?.[1];
  }

  it.each([
    ['english', english],
    ['arabic', arabic],
  ])('follows_the_language_that_dominates_on_the_%s_sheet', (_sheet, request) => {
    expect(directionOf(request, ENGLISH)).toBe('ltr');
    expect(directionOf(request, ARABIC)).toBe('rtl');
  });

  it.each([
    ['english', english, 'مخرج EXIT', 'ltr'],
    ['arabic', arabic, 'مخرج EXIT', 'rtl'],
  ])('follows_the_%s_sheet_when_neither_dominates', (_sheet, request, text, direction) => {
    expect(directionOf(request, text)).toBe(direction);
  });

  it('isolates_the_run_in_the_other_script', () => {
    const comments = [{ text: ENGLISH, requiresAction: true }];
    expect(reviewSheetV1.compose(withData({ comments })).indexHtml).toContain('<bdi>مخرج</bdi>');
    const data = { ...SAMPLE_REVIEW_SHEET_AR, comments: [{ text: ARABIC, requiresAction: true }] };
    expect(reviewSheetV1.compose({ ...arabic, data }).indexHtml).toContain(
      '<bdi>ARC-RCP-210</bdi>',
    );
  });
});

describe('the comments a code allows', () => {
  const none: object[] = [];
  const informative = [{ text: 'Noted.', requiresAction: false }];
  const acting = [{ text: 'Revise.', requiresAction: true }];
  const sheet = (outcome: Outcome, comments: object[]): ComposeRequest =>
    withData({ review: { ...SAMPLE_REVIEW_SHEET_EN.review, outcome }, comments });

  it.each([
    ['approved', none],
    ['approved', informative],
    ['approved_with_comments', informative],
    ['approved_with_comments', acting],
    ['revise_and_resubmit', acting],
    ['rejected', informative],
  ] as const)('accepts_%s_with_%j', (outcome, comments) => {
    expect(issuesOf(sheet(outcome, [...comments]))).toEqual([]);
  });

  it.each([
    ['approved', acting],
    ['approved_with_comments', none],
    ['revise_and_resubmit', none],
    ['rejected', none],
  ] as const)('refuses_%s_with_%j', (outcome, comments) => {
    expect(issuesOf(sheet(outcome, [...comments]))).toEqual(['data.comments']);
  });
});

describe('a review that is one step of a chain', () => {
  const awaiting = { chain: { complete: false, awaiting: 'Larkspur Developments' } };

  it.each(['approved', 'approved_with_comments'] as const)(
    'does_not_let_work_proceed_on_%s_before_the_next_approval',
    (outcome) => {
      const text = reading(reviewSheetV1.compose(withOutcome(outcome, awaiting)).indexHtml);
      expect(text).not.toContain('Work and ordering may proceed.');
      expect(text).toMatch(
        /This review is complete\. Work and ordering may proceed only after the approval of +Larkspur Developments/,
      );
      expect(text.includes('Comments must be incorporated')).toBe(
        outcome === 'approved_with_comments',
      );
    },
  );

  it('says_the_same_in_arabic', () => {
    const review = { ...SAMPLE_REVIEW_SHEET_AR.review, ...awaiting };
    const data = { ...SAMPLE_REVIEW_SHEET_AR, review };
    const text = reading(reviewSheetV1.compose({ ...arabic, data }).indexHtml);
    expect(text).toContain('إلا بعد اعتماد');
    expect(text).not.toContain('يجوز المباشرة بالعمل والتوريد. يجب');
  });

  it('keeps_the_refusal_on_a_code_that_stops_work', () => {
    const text = reading(reviewSheetV1.compose(withOutcome('rejected', awaiting)).indexHtml);
    expect(text).toContain('Work and ordering must not proceed.');
    expect(text).not.toContain('only after');
  });

  it.each([
    ['nothing', undefined],
    ['an unnamed approver', { complete: false }],
    ['a name on a finished chain', { complete: true, awaiting: 'Someone' }],
  ])('must_be_stated_and_refuses_%s', (_name, chain) => {
    const review = { ...SAMPLE_REVIEW_SHEET_EN.review, chain };
    expect(issuesOf(withData({ review }))[0]).toMatch(/^data\.review\.chain/);
  });
});

describe('the consequence in Arabic', () => {
  it.each([
    ['approved', 'يجوز المباشرة بالعمل والتوريد.'],
    ['approved_with_comments', 'يجب تنفيذ الملاحظات'],
    ['revise_and_resubmit', 'يعدل التقديم ويقدم إصدار جديد.'],
    ['rejected', 'يقدم مقترح جديد.'],
  ] as const)('is_stated_for_%s', (outcome, sentence) => {
    const review = { ...SAMPLE_REVIEW_SHEET_AR.review, outcome };
    const comments = SAMPLE_REVIEW_SHEET_AR.comments.map((comment) => ({
      ...comment,
      requiresAction: outcome !== 'approved',
    }));
    const data = { ...SAMPLE_REVIEW_SHEET_AR, review, comments };
    const { indexHtml } = reviewSheetV1.compose({ ...arabic, data });
    expect(reading(indexHtml)).toContain(sentence);
  });
});

describe('the stamp picture', () => {
  const withImage = (image: Uint8Array): ComposeRequest =>
    withData({ stamp: { ...SAMPLE_REVIEW_SHEET_EN.stamp, image } });

  it('is_a_complete_png', () => {
    expect(issuesOf(withImage(png(300, 200)))).toEqual([]);
  });

  it.each([
    ['a header and nothing else', bytes(header(4, 4))],
    ['no pixels', bytes(header(4, 4), END)],
    ['no end', bytes(header(4, 4), pixels(4, 4))],
    ['bytes after the end', bytes(header(4, 4), pixels(4, 4), END, new Uint8Array(4))],
    ['fewer pixels than its size', bytes(header(40, 40), pixels(4, 4), END)],
    ['more pixels than its size', bytes(header(4, 4), pixels(40, 40), END)],
    ['a side over the limit', png(2001, 1)],
    ['a damaged chunk', png().map((byte, i) => (i === 29 ? byte ^ 1 : byte))],
    ['a JPEG', new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 4, 0, 4, 1, 1, 0x11, 0])],
  ])('refuses_%s', (_name, image) => {
    expect(issuesOf(withImage(image))).toEqual(['data.stamp.image']);
  });
});

describe('a stamp picture over the limits', () => {
  /** What is said about the picture: a second sentence would mean it was unpacked. */
  function messagesFor(image: Uint8Array): string[] {
    try {
      reviewSheetV1.compose(withData({ stamp: { ...SAMPLE_REVIEW_SHEET_EN.stamp, image } }));
    } catch (error) {
      return (error as TemplateInputError).issues.map((issue) => issue.message);
    }
    return [];
  }

  it.each([
    ['whose header claims a huge size', bytes(header(60_000, 60_000), pixels(4, 4), END)],
    ['that is too large a file', bytes(header(4, 4), new Uint8Array(600 * 1024))],
  ])('is_not_unpacked_when_it_is_one_%s', (_name, image) => {
    expect(messagesFor(image)).toEqual([expect.stringMatching(/512 KiB|2000 x 2000/)]);
  });
});

describe('the limits of the input', () => {
  const comment = { text: 'Noted.', requiresAction: false };

  it('accepts_a_review_on_the_day_of_submission', () => {
    const reviewedOn = SAMPLE_REVIEW_SHEET_EN.submittal.submittedOn;
    const review = { ...SAMPLE_REVIEW_SHEET_EN.review, reviewedOn };
    expect(issuesOf(withData({ review }))).toEqual([]);
  });

  it('refuses_an_unknown_field_in_a_comment_or_the_review', () => {
    expect(issuesOf(withData({ comments: [{ ...comment, cost: 1 }] }))).toContain(
      'data.comments.0',
    );
    const review = { ...SAMPLE_REVIEW_SHEET_EN.review, fee: 1 };
    expect(issuesOf(withData({ review }))).toContain('data.review');
  });

  it('refuses_more_comments_than_the_limit_and_no_document', () => {
    const comments = Array.from({ length: MAX_COMMENTS + 1 }, () => comment);
    expect(issuesOf(withData({ comments }))).toContain('data.comments');
    expect(issuesOf(withData({ documents: [] }))).toContain('data.documents');
  });

  it('counts_only_the_comments_that_require_action', () => {
    const comments = [comment, comment, { ...comment, requiresAction: true }];
    const text = reading(reviewSheetV1.compose(withData({ comments })).indexHtml);
    expect(text).toContain('Comments 3');
    expect(text).toContain('Requiring action 1');
  });

  const pagesFor = (request: ComposeRequest, text: string, count = 30): number => {
    const comments = Array.from({ length: count }, () => ({ text, requiresAction: true }));
    const data = { ...(request.data as object), comments };
    return reviewSheetV1.compose({ ...request, data }).estimatedPages;
  };

  it('allows_fewer_characters_on_an_arabic_line', () => {
    const text = 'x'.repeat(64);
    expect(pagesFor(arabic, text)).toBeGreaterThan(pagesFor(english, text));
  });

  it('counts_a_capital_as_wider', () => {
    expect(pagesFor(english, 'X'.repeat(64))).toBeGreaterThan(pagesFor(english, 'x'.repeat(64)));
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
