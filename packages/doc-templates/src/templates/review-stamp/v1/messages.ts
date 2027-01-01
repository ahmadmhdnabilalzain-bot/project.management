import type { ReviewCode } from '../../../core/review-codes.js';
import type { DocumentLocale } from '../../../core/types.js';

export interface ReviewStampMessages {
  readonly reviewedBy: string;
  /** Before the date by which a returned submittal comes again. */
  readonly sendAgainBy: string;
  readonly reference: string;
  readonly revision: string;
  /** After the time of day. */
  readonly timeZone: string;
  readonly fingerprint: string;
  readonly title: string;
  /** Said when the decision carries no signature: the stamp never claims one. */
  readonly unsigned: string;
  /** The signed statement, around the signer's name, the date and the time. */
  readonly signed: { readonly by: string; readonly kept: string; readonly code: string };
  readonly disclaimer: string;
  readonly labels: Record<ReviewCode, string>;
  readonly conditions: Record<ReviewCode, string>;
  /** Said instead of a condition while another approval is open, before the company's name. */
  readonly awaiting: string;
}

const en: ReviewStampMessages = {
  reviewedBy: 'Reviewed by',
  sendAgainBy: 'Send again by',
  reference: 'Ref.',
  revision: 'Submittal rev.',
  timeZone: 'GST',
  fingerprint: 'SHA-256 of the reviewed sheet',
  title: 'Consultant’s review',
  unsigned: 'Review stamp. Not an electronic signature.',
  signed: {
    by: 'Signed electronically by',
    kept: 'The signature is kept with the record.',
    code: 'Signature ref.',
  },
  disclaimer: 'This review does not relieve the contractor of its duties under the contract.',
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
  sendAgainBy: 'يُعاد تقديمه في موعد أقصاه',
  reference: 'المرجع',
  revision: 'إصدار التقديم',
  timeZone: 'بتوقيت الإمارات',
  fingerprint: 'بصمة SHA-256 للمخطط الذي تمت مراجعته',
  title: 'مراجعة الاستشاري',
  unsigned: 'ختم مراجعة وليس توقيعاً إلكترونياً.',
  signed: {
    by: 'وُقّع إلكترونياً من',
    kept: 'يُحفظ التوقيع مع السجل.',
    code: 'مرجع التوقيع',
  },
  disclaimer: 'لا تعفي هذه المراجعة المقاول من مسؤولياته بموجب العقد.',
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
