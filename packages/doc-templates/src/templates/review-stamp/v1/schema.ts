import { z } from 'zod';
import { calendarDate, line, token } from '../../../core/fields.js';
import { signedDecision } from '../../../core/signed.js';
import { wholePng } from '../../../core/png.js';
import { REVIEW_CODES } from '../../../core/review-codes.js';

/** A4 in points, used until the job knows the sheet it draws on. */
const A4 = { widthPt: 595, heightPt: 842 };
/** The largest page a PDF may have (ISO 32000: 14,400 units). */
const side = z.number().min(72).max(14_400);

export const reviewStampSchema = z.strictObject({
  /** The sheet as the reader sees it: the stamp goes under it at a readable size. */
  page: z.strictObject({ widthPt: side, heightPt: side }).default(A4),
  outcome: z.enum(REVIEW_CODES),
  organisation: line(160),
  reviewerName: line(120),
  reviewerPosition: line(120),
  reviewedOn: calendarDate,
  /** Time of day in the Emirates, `HH:MM`. */
  reviewedAt: z.iso.time({ precision: -1 }),
  /** The date a returned submittal has to come again; printed only with a code that returns. */
  resubmitBy: calendarDate.optional(),
  // A number pattern of a project can give 160 characters.
  reference: token(160),
  revision: token(12),
  /** SHA-256 of the copy this stamp is drawn on: the sheet that was reviewed. */
  sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /**
   * Whether an approval is still open. Always stated: while one is, the stamp names who is still
   * to approve and says nothing about proceeding (RULINGS §17).
   */
  chain: z.discriminatedUnion('complete', [
    z.strictObject({ complete: z.literal(true) }),
    z.strictObject({ complete: z.literal(false), awaiting: line(160) }),
  ]),
  /** Present only when the decision was signed: the stamp then says who signed, and when. */
  signature: signedDecision.optional(),
  /** The reviewing company's seal (M03-5a). Without one the stamp draws the words alone. */
  seal: wholePng.optional(),
});

export type ReviewStampData = z.input<typeof reviewStampSchema>;
export type ReviewStampModel = z.output<typeof reviewStampSchema>;
