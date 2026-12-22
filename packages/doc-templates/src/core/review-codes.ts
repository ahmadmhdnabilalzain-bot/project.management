/** The fixed meanings of a review code (module 02 §5.3). A project chooses letter and label. */
import { z } from 'zod';
import { line } from './fields.js';

export const REVIEW_CODES = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
] as const;

export type ReviewCode = (typeof REVIEW_CODES)[number];

export const DEFAULT_REVIEW_LETTERS: Readonly<Record<ReviewCode, string>> = {
  approved: 'A',
  approved_with_comments: 'B',
  revise_and_resubmit: 'C',
  rejected: 'D',
};

const reviewCode = z.strictObject({
  letter: z.string().regex(/^[A-Z0-9]{1,3}$/, 'One to three capital letters or digits'),
  label: line(60),
});

/** A project's own letters and labels, in the document's language. */
export const projectReviewCodes = z
  .strictObject({
    approved: reviewCode,
    approved_with_comments: reviewCode,
    revise_and_resubmit: reviewCode,
    rejected: reviewCode,
  })
  .refine(
    (codes) => new Set(Object.values(codes).map(({ letter }) => letter)).size === 4,
    'Each code needs its own letter',
  )
  .refine(
    (codes) =>
      new Set(Object.values(codes).map(({ label }) => label.toLocaleLowerCase())).size === 4,
    'Each code needs its own label',
  );
