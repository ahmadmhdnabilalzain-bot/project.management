import type { DocumentLocale } from '../../../core/types.js';

export interface TableExportMessages {
  readonly generatedOn: string;
  readonly generatedBy: string;
  readonly rows: string;
  readonly none: string;
  readonly page: string;
  readonly of: string;
}

export const TABLE_EXPORT_MESSAGES: Readonly<Record<DocumentLocale, TableExportMessages>> = {
  en: {
    generatedOn: 'Exported on',
    generatedBy: 'Exported by',
    rows: 'Rows',
    none: 'No records.',
    page: 'Page',
    of: 'of',
  },
  ar: {
    generatedOn: 'تاريخ التصدير',
    generatedBy: 'صدّره',
    rows: 'عدد الصفوف',
    none: 'لا توجد سجلات.',
    page: 'صفحة',
    of: 'من',
  },
};
