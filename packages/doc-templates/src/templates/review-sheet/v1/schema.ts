import { z } from 'zod';
import { calendarDate, line, paragraph, token } from '../../../core/fields.js';
import { wholePng } from '../../../core/png.js';
import { signedDecision } from '../../../core/signed.js';
import { projectReviewCodes, REVIEW_CODES } from '../../../core/review-codes.js';

export const SUBMITTAL_KINDS = [
  'mas',
  'material_sample',
  'party_approval',
  'shop_drawing',
  'method_statement',
  'rams',
  'drawing',
  'specification',
  'boq',
] as const;

export const MAX_COMMENTS = 200;
export const MAX_REVIEWED_DOCUMENTS = 200;
/** A number pattern of a project can give about 150 characters; a document adds its place. */
const MAX_NUMBER_LENGTH = 160;

const comment = z.strictObject({
  /** As long as the comment of a decision (RULINGS §23). */
  text: paragraph(4000),
  requiresAction: z.boolean(),
  /** What the comment points at: a drawing, a sheet, a specification clause. */
  reference: line(80).optional(),
});

/** A review sheet carries no money: the strict object refuses any extra field (ADR-0017 D7). */
export const reviewSheetSchema = z
  .strictObject({
    project: z.strictObject({
      name: line(160),
      code: token(32),
      contractReference: token(60).optional(),
    }),
    submittal: z.strictObject({
      number: token(MAX_NUMBER_LENGTH),
      title: line(240),
      kind: z.enum(SUBMITTAL_KINDS),
      revision: token(12),
      submittedOn: calendarDate,
      specSection: line(80).optional(),
    }),
    submittedBy: line(160),
    subcontractor: line(160).optional(),
    documents: z
      .array(
        z.strictObject({
          number: token(MAX_NUMBER_LENGTH + 10),
          title: line(240),
          revision: token(12),
        }),
      )
      .min(1)
      .max(MAX_REVIEWED_DOCUMENTS),
    review: z.strictObject({
      outcome: z.enum(REVIEW_CODES),
      organisation: line(160),
      reviewerName: line(120),
      reviewerPosition: line(120),
      reviewedOn: calendarDate,
      /** The days the reviewer's turn began and was due, where the record holds them. */
      receivedOn: calendarDate.optional(),
      dueOn: calendarDate.optional(),
      /** The date a returned submittal has to come again. */
      resubmitBy: calendarDate.optional(),
      /** Contracts that ask for a clean copy after a "with comments" code (module 02 §5.3). */
      resubmitForRecord: z.boolean().default(false),
      /**
       * Whether an approval step is still open after this review. Always stated: a sheet may
       * not say that work may proceed while another party's approval is pending.
       */
      chain: z.discriminatedUnion('complete', [
        z.strictObject({ complete: z.literal(true) }),
        z.strictObject({ complete: z.literal(false), awaiting: line(160) }),
      ]),
    }),
    comments: z.array(comment).max(MAX_COMMENTS),
    /** Present only when the decision was signed; the signature place then records it. */
    signature: signedDecision.optional(),
    /** The reviewing organisation's review stamp: its name in the document's language. */
    stamp: z.strictObject({ name: line(160), image: wholePng.optional() }),
    reviewCodes: projectReviewCodes.optional(),
  })
  .refine((data) => data.review.reviewedOn >= data.submittal.submittedOn, {
    path: ['review', 'reviewedOn'],
    error: 'The review date is before the submission date',
  })
  .refine(({ review, comments }) => review.outcome === 'approved' || comments.length > 0, {
    // Module 02 R-25 for a code that stops work; a code "with comments" needs one by name.
    path: ['comments'],
    error: 'This review code needs at least one comment',
  })
  .refine(
    ({ review, comments }) =>
      review.outcome !== 'approved' || comments.every((item) => !item.requiresAction),
    { path: ['comments'], error: 'An approval carries no comment that requires action' },
  )
  .refine(
    ({ review }) => !review.resubmitForRecord || review.outcome === 'approved_with_comments',
    {
      path: ['review', 'resubmitForRecord'],
      error: 'Only a code with comments is resubmitted for record',
    },
  );

export type ReviewSheetData = z.input<typeof reviewSheetSchema>;
export type ReviewSheetModel = z.output<typeof reviewSheetSchema>;
