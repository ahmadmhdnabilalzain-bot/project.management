import type { ReviewCode } from '../../../core/review-codes.js';
import type { DocumentLocale } from '../../../core/types.js';
import type { SUBMITTAL_KINDS } from './schema.js';

type Kind = (typeof SUBMITTAL_KINDS)[number];

export interface ReviewSheetMessages {
  readonly documentType: string;
  readonly number: string;
  readonly revision: string;
  /** Before the revision number in the running footer. */
  readonly footerRevision: string;
  readonly project: string;
  readonly contractReference: string;
  readonly kind: string;
  readonly specSection: string;
  readonly submittedBy: string;
  readonly subcontractor: string;
  readonly submittedOn: string;
  readonly subject: string;
  readonly documents: string;
  readonly result: string;
  readonly reviewedBy: string;
  readonly reviewedOn: string;
  readonly receivedOn: string;
  readonly dueOn: string;
  /** In the place of `reviewedOn` where the day of receipt is printed above it. */
  readonly answeredOn: string;
  readonly sendAgainBy: string;
  /** The one word on the drawn stamp. */
  readonly reviewed: string;
  /** Printed in the result frame whatever the code. */
  readonly disclaimer: string;
  readonly comments: string;
  readonly commentNumber: string;
  readonly comment: string;
  readonly action: string;
  readonly actionRequired: string;
  readonly noAction: string;
  readonly noComments: string;
  readonly totalComments: string;
  readonly totalActions: string;
  readonly signatureSlot: string;
  /** The signed statement, around the signer's name, the date and the time. */
  readonly signed: { readonly by: string; readonly kept: string; readonly code: string };
  readonly timeZone: string;
  readonly legend: string;
  readonly page: string;
  readonly pageOf: string;
  readonly kinds: Record<Kind, string>;
  readonly reviewCodes: Record<ReviewCode, string>;
  /** What each meaning allows. Fixed here, so no project label can change the claim. */
  readonly conditions: Record<ReviewCode, string>;
  readonly resubmitForRecord: string;
  /** Said instead of the condition while another approval is pending: lead, name, tail. */
  readonly pendingApproval: string;
  readonly pendingApprovalTail: Readonly<Record<'approved' | 'approved_with_comments', string>>;
}

const en: ReviewSheetMessages = {
  documentType: 'Submittal Review Sheet',
  number: 'Submittal No.',
  revision: 'Revision',
  footerRevision: 'Rev',
  project: 'Project',
  contractReference: 'Contract ref.',
  kind: 'Submittal type',
  specSection: 'Specification',
  submittedBy: 'Submitted by',
  subcontractor: 'Subcontractor',
  submittedOn: 'Date submitted',
  subject: 'Subject',
  documents: 'Documents reviewed',
  result: 'Review result',
  reviewedBy: 'Reviewed by',
  reviewedOn: 'Date of review',
  receivedOn: 'Received for review',
  dueOn: 'Review due',
  answeredOn: 'Answered',
  sendAgainBy: 'Send again by',
  reviewed: 'Reviewed',
  disclaimer:
    'This review does not relieve the contractor of its responsibilities under the contract, and does not accept any deviation that was not declared.',
  comments: 'Review comments',
  commentNumber: 'No.',
  comment: 'Comment',
  action: 'Action',
  actionRequired: 'Required',
  noAction: 'For information',
  noComments: 'No comments were recorded.',
  totalComments: 'Comments',
  totalActions: 'Requiring action',
  signatureSlot: 'Reserved for the electronic signature record',
  signed: {
    by: 'Signed electronically by',
    kept: 'The signature is kept with the record.',
    code: 'Signature ref.',
  },
  timeZone: 'GST',
  legend: 'Review codes',
  page: 'Page',
  pageOf: 'of',
  kinds: {
    mas: 'Material submittal',
    material_sample: 'Material sample',
    party_approval: 'Subcontractor or supplier approval',
    shop_drawing: 'Shop drawing',
    method_statement: 'Method statement',
    rams: 'Risk assessment and method statement',
    drawing: 'Drawing',
    specification: 'Specification',
    boq: 'Bill of quantities',
  },
  reviewCodes: {
    approved: 'Approved',
    approved_with_comments: 'Approved with comments',
    revise_and_resubmit: 'Revise and resubmit',
    rejected: 'Rejected',
  },
  conditions: {
    approved: 'Work and ordering may proceed.',
    approved_with_comments:
      'Work and ordering may proceed. Comments must be incorporated and acknowledged by the contractor.',
    revise_and_resubmit:
      'Work and ordering must not proceed. Revise the submittal and submit a new revision.',
    rejected: 'Work and ordering must not proceed. Submit a new proposal.',
  },
  resubmitForRecord: 'Resubmit for record with the comments incorporated.',
  pendingApproval:
    'This review is complete. Work and ordering may proceed only after the approval of',
  pendingApprovalTail: {
    approved: '.',
    approved_with_comments: '. Comments must be incorporated and acknowledged by the contractor.',
  },
};

// Arabic wording is a draft for a native reader, as the demo stamp names are.
const ar: ReviewSheetMessages = {
  documentType: 'نموذج مراجعة التقديم',
  number: 'رقم التقديم',
  revision: 'الإصدار',
  footerRevision: 'الإصدار',
  project: 'المشروع',
  contractReference: 'مرجع العقد',
  kind: 'نوع التقديم',
  specSection: 'المواصفة',
  submittedBy: 'مقدم من',
  subcontractor: 'مقاول الباطن',
  submittedOn: 'تاريخ التقديم',
  subject: 'الموضوع',
  documents: 'المستندات التي تمت مراجعتها',
  result: 'نتيجة المراجعة',
  reviewedBy: 'المراجع',
  reviewedOn: 'تاريخ المراجعة',
  receivedOn: 'تاريخ الاستلام للمراجعة',
  dueOn: 'موعد المراجعة',
  answeredOn: 'تاريخ الرد',
  sendAgainBy: 'يُعاد تقديمه في موعد أقصاه',
  reviewed: 'تمت المراجعة',
  disclaimer:
    'لا تعفي هذه المراجعة المقاول من مسؤولياته بموجب العقد، ولا تعد قبولاً لأي انحراف لم يصرح عنه.',
  comments: 'ملاحظات المراجعة',
  commentNumber: 'رقم',
  comment: 'الملاحظة',
  action: 'الإجراء',
  actionRequired: 'مطلوب',
  noAction: 'للعلم',
  noComments: 'لم تسجل أي ملاحظات.',
  totalComments: 'عدد الملاحظات',
  totalActions: 'تتطلب إجراء',
  signatureSlot: 'مخصص لسجل التوقيع الإلكتروني',
  signed: {
    by: 'وُقّع إلكترونياً من',
    kept: 'يُحفظ التوقيع مع السجل.',
    code: 'مرجع التوقيع',
  },
  timeZone: 'بتوقيت الإمارات',
  legend: 'رموز المراجعة',
  page: 'صفحة',
  pageOf: 'من',
  kinds: {
    mas: 'تقديم مواد',
    material_sample: 'عينة مواد',
    party_approval: 'اعتماد مقاول باطن أو مورّد',
    shop_drawing: 'مخطط تنفيذي',
    method_statement: 'أسلوب تنفيذ',
    rams: 'تقييم المخاطر وأسلوب التنفيذ',
    drawing: 'رسم',
    specification: 'مواصفة',
    boq: 'جدول كميات',
  },
  reviewCodes: {
    approved: 'معتمد',
    approved_with_comments: 'معتمد مع ملاحظات',
    revise_and_resubmit: 'يعدل ويعاد تقديمه',
    rejected: 'مرفوض',
  },
  conditions: {
    approved: 'يجوز المباشرة بالعمل والتوريد.',
    approved_with_comments:
      'يجوز المباشرة بالعمل والتوريد. يجب تنفيذ الملاحظات وإقرار المقاول باستلامها.',
    revise_and_resubmit: 'لا يجوز المباشرة بالعمل أو التوريد. يعدل التقديم ويقدم إصدار جديد.',
    rejected: 'لا يجوز المباشرة بالعمل أو التوريد. يقدم مقترح جديد.',
  },
  resubmitForRecord: 'يعاد التقديم للسجل متضمناً الملاحظات.',
  pendingApproval: 'اكتملت هذه المراجعة. لا يجوز المباشرة بالعمل والتوريد إلا بعد اعتماد',
  pendingApprovalTail: {
    approved: '.',
    approved_with_comments: '. يجب تنفيذ الملاحظات وإقرار المقاول باستلامها.',
  },
};

export const REVIEW_SHEET_MESSAGES: Readonly<Record<DocumentLocale, ReviewSheetMessages>> = {
  en,
  ar,
};
