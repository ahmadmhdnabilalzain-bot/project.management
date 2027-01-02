import type { Account, AccountType, ControlKind } from '@pm/ledger';

/**
 * The chart a company starts from and then edits (design `company-accounts.md` section 2). It is a
 * starting point only: its mapping to a tax return and to IFRS needs professional review
 * (section 11). Project costs (51xx to 55xx) require a project on every line.
 */
const account = (
  code: string,
  type: AccountType,
  nameEn: string,
  nameAr: string,
  extra: { control?: ControlKind; requiresProject?: boolean } = {},
): Account => ({ code, type, nameEn, nameAr, ...extra });

const cost = (code: string, nameEn: string, nameAr: string): Account =>
  account(code, 'expense', nameEn, nameAr, { requiresProject: true });

export const CONSTRUCTION_CHART: readonly Account[] = [
  account('1100', 'asset', 'Bank', 'المصرف', { control: 'bank' }),
  account('1110', 'asset', 'Petty cash', 'العهدة النقدية'),
  account('1200', 'asset', 'Trade receivables', 'الذمم المدينة التجارية', {
    control: 'receivable',
  }),
  account('1210', 'asset', 'Retention held by customers', 'محتجزات لدى العملاء', {
    control: 'receivable',
  }),
  account('1300', 'asset', 'Input VAT', 'ضريبة القيمة المضافة على المدخلات', {
    control: 'input_tax',
  }),
  account('1400', 'asset', 'Advances to suppliers', 'دفعات مقدمة للموردين'),
  account('1500', 'asset', 'Property, plant and equipment', 'الممتلكات والآلات والمعدات'),
  account('1590', 'asset', 'Accumulated depreciation', 'مجمع الإهلاك'),
  account('2100', 'liability', 'Trade payables', 'الذمم الدائنة التجارية', { control: 'payable' }),
  account('2110', 'liability', 'Retention held from suppliers', 'محتجزات للموردين', {
    control: 'payable',
  }),
  account('2200', 'liability', 'Output VAT', 'ضريبة القيمة المضافة على المخرجات', {
    control: 'output_tax',
  }),
  account('2300', 'liability', 'Wages payable', 'أجور مستحقة الدفع'),
  account('2310', 'liability', 'End of service benefits', 'مخصص مكافأة نهاية الخدمة'),
  account('2400', 'liability', 'Advances from customers', 'دفعات مقدمة من العملاء'),
  account('2500', 'liability', 'Loans', 'القروض'),
  account('2600', 'liability', 'Corporate tax payable', 'ضريبة الشركات المستحقة'),
  account('3100', 'equity', 'Share capital', 'رأس المال'),
  account('3200', 'equity', 'Retained earnings', 'الأرباح المحتجزة', {
    control: 'retained_earnings',
  }),
  account('3300', 'equity', "Owner's current account", 'الحساب الجاري للمالك'),
  account('4100', 'income', 'Contract income', 'إيرادات العقود'),
  account('4200', 'income', 'Other income', 'إيرادات أخرى'),
  cost('5100', 'Materials', 'المواد'),
  cost('5200', 'Subcontractors', 'مقاولو الباطن'),
  cost('5300', 'Site labour', 'عمالة الموقع'),
  cost('5400', 'Plant and equipment hire', 'استئجار الآلات والمعدات'),
  cost('5500', 'Site overheads', 'مصاريف الموقع غير المباشرة'),
  account('6100', 'expense', 'Office salaries', 'رواتب المكتب'),
  account('6200', 'expense', 'Rent', 'الإيجار'),
  account('6300', 'expense', 'Utilities', 'المرافق'),
  account('6400', 'expense', 'Bank charges', 'الرسوم المصرفية'),
  account('6500', 'expense', 'Fines and penalties', 'الغرامات والجزاءات'),
  account('6600', 'expense', 'Depreciation', 'الإهلاك'),
  account('6900', 'expense', 'Corporate tax expense', 'مصروف ضريبة الشركات'),
];
