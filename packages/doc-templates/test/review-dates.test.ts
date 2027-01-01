import { describe, expect, it } from 'vitest';
import { SAMPLE_REVIEW_SHEET_EN, SAMPLE_REVIEW_THEME_EN } from '../src/fixtures/review-sheet.js';
import { pageText, type ReviewStampData, reviewSheetV1, reviewStampV1 } from '../src/index.js';

const DATES = { receivedOn: '2026-03-02', dueOn: '2026-03-16', resubmitBy: '2026-03-30' };

const STAMP: ReviewStampData = {
  outcome: 'approved',
  organisation: 'Meridian Engineering Consultants',
  reviewerName: 'Sara Al Mansoori',
  reviewerPosition: 'Resident engineer',
  reviewedOn: '2026-03-05',
  reviewedAt: '14:05',
  reference: 'DXB1-SUB-0042',
  revision: '1',
  sourceSha256: 'a'.repeat(64),
  chain: { complete: true },
};

const read = (html: string): string => pageText(html).replace(/\s+/g, ' ');

const sheet = (outcome: ReviewStampData['outcome']): string =>
  read(
    reviewSheetV1.compose({
      locale: 'en',
      theme: SAMPLE_REVIEW_THEME_EN,
      data: {
        ...SAMPLE_REVIEW_SHEET_EN,
        review: { ...SAMPLE_REVIEW_SHEET_EN.review, ...DATES, outcome },
        comments: [{ text: 'Widen the corridor.', requiresAction: outcome !== 'approved' }],
      },
    }).indexHtml,
  );

const stamp = (outcome: ReviewStampData['outcome'], locale: 'en' | 'ar' = 'en'): string =>
  read(
    reviewStampV1.compose({
      locale,
      theme: { organisation: 'Host' },
      data: { ...STAMP, resubmitBy: DATES.resubmitBy, outcome },
    }).indexHtml,
  );

describe('the dates of a review on its documents', () => {
  it('prints_when_the_sheet_was_received_due_and_answered', () => {
    const text = sheet('revise_and_resubmit');

    expect(text).toMatch(/Received for review ?02 Mar 2026/);
    expect(text).toMatch(/Review due ?16 Mar 2026/);
    expect(text).toMatch(/Answered ?05 Mar 2026/);
  });

  it.each(['revise_and_resubmit', 'rejected'] as const)(
    'says_when_to_send_it_again_on_%s',
    (outcome) => {
      for (const text of [sheet(outcome), stamp(outcome)]) {
        expect(text).toMatch(/Send again by ?30 March 2026/);
      }
    },
  );

  it.each(['approved', 'approved_with_comments'] as const)(
    'names_no_date_to_send_it_again_on_%s_even_when_given_one',
    (outcome) => {
      for (const text of [sheet(outcome), stamp(outcome)]) {
        expect(text).not.toContain('Send again by');
        expect(text).not.toContain('30 March 2026');
      }
    },
  );

  it('calls_the_number_on_the_stamp_the_revision_of_the_submittal', () => {
    expect(stamp('approved')).toMatch(/Submittal rev\. ?1/);
    expect(stamp('approved', 'ar')).toMatch(/إصدار التقديم ?1/);
  });
});
