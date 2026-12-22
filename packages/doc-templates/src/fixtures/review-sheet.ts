/**
 * Sample review sheets, taken from the demo seed's stamped review story (`sub-007`,
 * `docs/design/demo-seed`). Every company and person is fictional.
 */
import type { DocumentTheme } from '../core/theme.js';
import type { ReviewSheetData } from '../templates/review-sheet/v1/schema.js';

export const SAMPLE_REVIEW_THEME_EN: DocumentTheme = {
  organisation: 'Alder and Finch Architects',
  addressLines: ['Lead consultant', 'Dubai, United Arab Emirates'],
};

export const SAMPLE_REVIEW_SHEET_EN: ReviewSheetData = {
  project: { name: 'Larkspur Heights Tower', code: 'LHT' },
  submittal: {
    number: 'SUB-FC-MAS-016',
    title: 'CCTV cameras and network video recorder',
    kind: 'mas',
    revision: '1',
    submittedOn: '2026-03-04',
  },
  submittedBy: 'Palmcool Building Services LLC',
  subcontractor: 'Sentinel Vision Security Systems LLC',
  documents: [
    { number: 'SVS-CCTV-DS-001', title: 'Camera and recorder datasheets', revision: '1' },
    { number: 'SVS-CCTV-CS-001', title: 'Compliance statement', revision: '1' },
  ],
  review: {
    outcome: 'approved_with_comments',
    organisation: 'Alder and Finch Architects',
    reviewerName: 'Anouk Farouk',
    reviewerPosition: 'Lead consultant design manager',
    reviewedOn: '2026-03-05',
    chain: { complete: true },
  },
  comments: [
    {
      text: 'Confirm camera mounting height against ceiling level on ARC-RCP-210 revision D.',
      requiresAction: true,
      reference: 'ARC-RCP-210 revision D',
    },
    {
      text: 'Provide ceiling void clearance and power supply details for the L7 to L9 corridors.',
      requiresAction: true,
    },
  ],
  stamp: { name: 'Alder Finch review stamp' },
};

export const SAMPLE_REVIEW_THEME_AR: DocumentTheme = {
  organisation: 'ألدر وفينش للعمارة',
  addressLines: ['الاستشاري الرئيسي', 'دبي، الإمارات العربية المتحدة'],
};

export const SAMPLE_REVIEW_SHEET_AR: ReviewSheetData = {
  ...SAMPLE_REVIEW_SHEET_EN,
  project: { name: 'برج لاركسبور هايتس', code: 'LHT' },
  submittal: {
    ...SAMPLE_REVIEW_SHEET_EN.submittal,
    title: 'كاميرات المراقبة ومسجل الفيديو الشبكي',
  },
  submittedBy: 'بالم كول لخدمات المباني ذ.م.م',
  subcontractor: 'سنتينل فيجن للأنظمة الأمنية ذ.م.م',
  documents: [
    { number: 'SVS-CCTV-DS-001', title: 'نشرات بيانات الكاميرات والمسجل', revision: '1' },
    { number: 'SVS-CCTV-CS-001', title: 'بيان المطابقة', revision: '1' },
  ],
  review: {
    outcome: 'approved_with_comments',
    organisation: 'ألدر وفينش للعمارة',
    reviewerName: 'أنوك فاروق',
    reviewerPosition: 'مدير التصميم لدى الاستشاري الرئيسي',
    reviewedOn: '2026-03-05',
    chain: { complete: true },
  },
  comments: [
    {
      text: 'يرجى تأكيد ارتفاع الكاميرات مقارنة بمنسوب السقف في المخطط ARC-RCP-210 الإصدار D.',
      requiresAction: true,
      reference: 'ARC-RCP-210 الإصدار D',
    },
    {
      text: 'يرجى تقديم تفاصيل الفراغ فوق السقف وتغذية الطاقة لممرات الطوابق L7 إلى L9.',
      requiresAction: true,
    },
  ],
  stamp: { name: 'ختم المراجعة لشركة ألدر وفينش' },
};
