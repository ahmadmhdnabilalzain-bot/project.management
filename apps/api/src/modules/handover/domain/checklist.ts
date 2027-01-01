/** The standard items of a handover package: one for each category but "other". */
import type { CloseoutCategory } from '@pm/contracts';

export interface StandardItem {
  readonly key: Exclude<CloseoutCategory, 'other'>;
  readonly titleEn: string;
  readonly titleAr: string;
}

export const STANDARD_ITEMS: readonly StandardItem[] = [
  {
    key: 'om_manual',
    titleEn: 'Operation and maintenance manuals',
    titleAr: 'أدلة التشغيل والصيانة',
  },
  { key: 'as_built_drawing', titleEn: 'As-built drawings', titleAr: 'المخططات كما نُفِّذت' },
  {
    key: 'test_commissioning_certificate',
    titleEn: 'Testing and commissioning certificates',
    titleAr: 'شهادات الفحص والتشغيل التجريبي',
  },
  {
    key: 'warranty_guarantee',
    titleEn: 'Warranties and guarantees',
    titleAr: 'الضمانات والكفالات',
  },
  { key: 'asset_register', titleEn: 'Asset register', titleAr: 'سجل الأصول' },
  { key: 'training_record', titleEn: 'Training records', titleAr: 'سجلات التدريب' },
  { key: 'spare_parts', titleEn: 'Spare parts', titleAr: 'قطع الغيار' },
  { key: 'keys', titleEn: 'Keys and access devices', titleAr: 'المفاتيح وأدوات الدخول' },
];
