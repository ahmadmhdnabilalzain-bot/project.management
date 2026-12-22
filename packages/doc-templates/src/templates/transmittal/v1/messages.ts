import type { DocumentLocale } from '../../../core/types.js';
import type { DELIVERY_METHODS, REVIEW_CODES, TRANSMITTAL_PURPOSES } from './schema.js';

type Purpose = (typeof TRANSMITTAL_PURPOSES)[number];
type Method = (typeof DELIVERY_METHODS)[number];
type ReviewCode = (typeof REVIEW_CODES)[number];

export interface TransmittalMessages {
  readonly documentType: string;
  readonly number: string;
  readonly from: string;
  readonly to: string;
  readonly project: string;
  readonly projectCode: string;
  readonly contractReference: string;
  readonly issueDate: string;
  readonly responseRequiredBy: string;
  readonly method: string;
  readonly copyTo: string;
  readonly subject: string;
  readonly issuedFor: string;
  readonly itemNumber: string;
  readonly documentNumber: string;
  readonly title: string;
  readonly revision: string;
  readonly statusCode: string;
  readonly copies: string;
  readonly totalDocuments: string;
  readonly remarks: string;
  readonly issuedBy: string;
  readonly receivedBy: string;
  readonly name: string;
  readonly position: string;
  readonly signature: string;
  readonly date: string;
  readonly page: string;
  readonly pageOf: string;
  readonly notStated: string;
  readonly purposes: Record<Purpose, string>;
  readonly methods: Record<Method, string>;
  readonly legend: string;
  readonly reviewCodes: Record<ReviewCode, string>;
}

const en: TransmittalMessages = {
  documentType: 'Document Transmittal',
  number: 'Transmittal No.',
  from: 'From',
  to: 'To',
  project: 'Project',
  projectCode: 'Project code',
  contractReference: 'Contract ref.',
  issueDate: 'Date of issue',
  responseRequiredBy: 'Response required by',
  method: 'Sent via',
  copyTo: 'Copy to',
  subject: 'Subject',
  issuedFor: 'Issued for',
  itemNumber: '#',
  documentNumber: 'Document No.',
  title: 'Title',
  revision: 'Rev.',
  statusCode: 'Status',
  copies: 'Copies',
  totalDocuments: 'Documents enclosed',
  remarks: 'Remarks',
  issuedBy: 'Issued by',
  receivedBy: 'Received by',
  name: 'Name',
  position: 'Position',
  signature: 'Signature',
  date: 'Date',
  page: 'Page',
  pageOf: 'of',
  notStated: '—',
  purposes: {
    for_approval: 'Approval',
    for_review: 'Review and comment',
    for_construction: 'Construction',
    for_information: 'Information',
    as_requested: 'As requested',
  },
  methods: { platform: 'Project platform', email: 'Email', courier: 'Courier', hand: 'By hand' },
  legend: 'Status codes',
  reviewCodes: {
    approved: 'Approved',
    approved_with_comments: 'Approved with comments',
    revise_and_resubmit: 'Revise and resubmit',
    rejected: 'Rejected',
  },
};

const ar: TransmittalMessages = {
  documentType: 'إشعار إرسال مستندات',
  number: 'رقم الإرسال',
  from: 'من',
  to: 'إلى',
  project: 'المشروع',
  projectCode: 'رمز المشروع',
  contractReference: 'مرجع العقد',
  issueDate: 'تاريخ الإصدار',
  responseRequiredBy: 'الرد مطلوب قبل',
  method: 'وسيلة الإرسال',
  copyTo: 'نسخة إلى',
  subject: 'الموضوع',
  issuedFor: 'الغرض من الإصدار',
  itemNumber: 'م',
  documentNumber: 'رقم المستند',
  title: 'العنوان',
  revision: 'المراجعة',
  statusCode: 'الحالة',
  copies: 'النسخ',
  totalDocuments: 'عدد المستندات المرفقة',
  remarks: 'ملاحظات',
  issuedBy: 'أصدره',
  receivedBy: 'استلمه',
  name: 'الاسم',
  position: 'المنصب',
  signature: 'التوقيع',
  date: 'التاريخ',
  page: 'صفحة',
  pageOf: 'من',
  notStated: '—',
  purposes: {
    for_approval: 'الاعتماد',
    for_review: 'المراجعة وإبداء الملاحظات',
    for_construction: 'التنفيذ',
    for_information: 'العلم',
    as_requested: 'حسب الطلب',
  },
  methods: {
    platform: 'منصة المشروع',
    email: 'البريد الإلكتروني',
    courier: 'شركة التوصيل',
    hand: 'تسليم باليد',
  },
  legend: 'رموز الحالة',
  reviewCodes: {
    approved: 'معتمد',
    approved_with_comments: 'معتمد مع ملاحظات',
    revise_and_resubmit: 'يعدل ويعاد تقديمه',
    rejected: 'مرفوض',
  },
};

export const TRANSMITTAL_MESSAGES: Record<DocumentLocale, TransmittalMessages> = { en, ar };
