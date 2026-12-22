/**
 * Synthetic sample data: used by the tests of this package and of the renderer, and by previews.
 * Every name is fictional.
 */
import type { DocumentTheme } from '../core/theme.js';
import type { TransmittalData } from '../templates/transmittal/v1/schema.js';

export const SAMPLE_THEME_EN: DocumentTheme = {
  organisation: 'Meridian Engineering Consultants',
  addressLines: ['Office 1204, Example Tower, Business Bay', 'Dubai, United Arab Emirates'],
};

export const SAMPLE_TRANSMITTAL_EN: TransmittalData = {
  transmittalNumber: 'MEC-TR-000148',
  issueDate: '2026-03-17',
  responseRequiredBy: '2026-03-31',
  project: {
    name: 'Harbour Gate Residences, Plot C-14',
    code: 'HGR-C14',
    contractReference: 'HGR/MC/2025/007',
  },
  from: {
    organisation: 'Meridian Engineering Consultants',
    contactName: 'Document Control',
    addressLines: ['Business Bay, Dubai'],
  },
  to: {
    organisation: 'Falcon Ridge Contracting L.L.C.',
    contactName: 'Project Manager',
    addressLines: ['Site Office, Plot C-14', 'Dubai'],
  },
  copyTo: ['Northshore Developments (Client)'],
  subject: 'Structural shop drawings, podium levels P1 to P3',
  method: 'platform',
  purposes: ['for_construction'],
  items: [
    {
      documentNumber: 'HGR-FRC-SD-ST-P1-0101',
      title: 'Podium level P1 slab reinforcement layout, zone A',
      revision: 'C',
      statusCode: 'A',
      copies: 1,
    },
    {
      documentNumber: 'HGR-FRC-SD-ST-P2-0102',
      title: 'Podium level P2 slab reinforcement layout, zone A',
      revision: 'B',
      statusCode: 'B',
      copies: 1,
    },
    {
      documentNumber: 'HGR-FRC-SD-ST-P3-0110',
      title: 'Podium level P3 column schedule and lap details',
      revision: 'A',
      statusCode: 'B',
      copies: 2,
    },
  ],
  remarks:
    'Status B items may proceed, subject to the comments on the reviewed sheets.\nResubmit the revised drawings within 14 days.',
  issuedBy: { name: 'Sample Engineer', position: 'Resident Engineer' },
};

export const SAMPLE_THEME_AR: DocumentTheme = {
  organisation: 'ميريديان للاستشارات الهندسية',
  addressLines: ['الخليج التجاري، دبي', 'الإمارات العربية المتحدة'],
};

export const SAMPLE_TRANSMITTAL_AR: TransmittalData = {
  ...SAMPLE_TRANSMITTAL_EN,
  project: {
    name: 'مساكن بوابة الميناء، قطعة C-14',
    code: 'HGR-C14',
    contractReference: 'HGR/MC/2025/007',
  },
  from: { organisation: 'ميريديان للاستشارات الهندسية', contactName: 'ضبط المستندات' },
  to: { organisation: 'فالكون ريدج للمقاولات ذ.م.م', contactName: 'مدير المشروع' },
  copyTo: ['نورث شور للتطوير (المالك)'],
  subject: 'الرسومات التنفيذية الإنشائية، طوابق البوديوم P1 إلى P3',
  items: [
    {
      documentNumber: 'HGR-FRC-SD-ST-P1-0101',
      title: 'مخطط تسليح بلاطة الطابق P1، المنطقة A',
      revision: 'C',
      statusCode: 'A',
      copies: 1,
    },
    {
      documentNumber: 'HGR-FRC-SD-ST-P2-0102',
      title: 'مخطط تسليح بلاطة الطابق P2 (Podium slab)، المنطقة A',
      revision: 'B',
      statusCode: 'B',
      copies: 1,
    },
    {
      documentNumber: 'HGR-FRC-SD-ST-P3-0110',
      title: 'جدول الأعمدة وتفاصيل الوصلات للطابق P3',
      revision: 'A',
      statusCode: 'B',
      copies: 2,
    },
  ],
  remarks: 'يمكن المباشرة في البنود ذات الحالة B مع مراعاة الملاحظات.\nيعاد التقديم خلال 14 يوماً.',
  issuedBy: { name: 'مهندس تجريبي', position: 'المهندس المقيم' },
};
