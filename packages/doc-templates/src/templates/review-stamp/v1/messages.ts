import type { ReviewCode } from '../../../core/review-codes.js';
import type { DocumentLocale } from '../../../core/types.js';

export interface ReviewStampMessages {
  readonly reviewedBy: string;
  readonly reference: string;
  readonly revision: string;
  /** After the time of day. */
  readonly timeZone: string;
  readonly fingerprint: string;
  /** The stamp never claims what does not exist: no signature is made yet. */
  readonly unsigned: string;
  readonly labels: Record<ReviewCode, string>;
  readonly conditions: Record<ReviewCode, string>;
  /** Said instead of a condition while another approval is open, before the company's name. */
  readonly awaiting: string;
}

const en: ReviewStampMessages = {
  reviewedBy: 'Reviewed by',
  reference: 'Ref.',
  revision: 'Rev.',
  timeZone: 'GST',
  fingerprint: 'SHA-256 of the reviewed sheet',
  unsigned: 'Review stamp. Not an electronic signature.',
  labels: {
    approved: 'Approved',
    approved_with_comments: 'Approved with comments',
    revise_and_resubmit: 'Revise and resubmit',
    rejected: 'Rejected',
  },
  conditions: {
    approved: 'Work and ordering may proceed.',
    approved_with_comments: 'Work and ordering may proceed. Incorporate the comments.',
    revise_and_resubmit: 'Work and ordering must not proceed.',
    rejected: 'Work and ordering must not proceed.',
  },
  awaiting: 'Still to be approved by',
};

// Arabic wording is a draft for a native reader, as that of the review sheet is.
const ar: ReviewStampMessages = {
  reviewedBy: 'تمت المراجعة من',
  reference: 'المرجع',
  revision: 'الإصدار',
  timeZone: 'بتوقيت الإمارات',
  fingerprint: 'بصمة SHA-256 للمخطط الذي تمت مراجعته',
  unsigned: 'ختم مراجعة وليس توقيعاً إلكترونياً.',
  labels: {
    approved: 'معتمد',
    approved_with_comments: 'معتمد مع ملاحظات',
    revise_and_resubmit: 'يعدل ويعاد تقديمه',
    rejected: 'مرفوض',
  },
  conditions: {
    approved: 'يجوز المباشرة بالعمل والتوريد.',
    approved_with_comments: 'يجوز المباشرة بالعمل والتوريد. يجب تنفيذ الملاحظات.',
    revise_and_resubmit: 'لا يجوز المباشرة بالعمل أو التوريد.',
    rejected: 'لا يجوز المباشرة بالعمل أو التوريد.',
  },
  awaiting: 'بانتظار اعتماد',
};

export const REVIEW_STAMP_MESSAGES: Readonly<Record<DocumentLocale, ReviewStampMessages>> = {
  en,
  ar,
};
