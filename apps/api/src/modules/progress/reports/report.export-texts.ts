/** The words of a report's spreadsheet, in both languages. */
import type { ExportLocale, Milestone, PartyType, ReportField } from '@pm/contracts';

interface Texts {
  readonly title: string;
  readonly curve: string;
  readonly milestones: string;
  readonly code: string;
  readonly workPackage: string;
  readonly weight: string;
  readonly planned: string;
  readonly claimed: string;
  readonly certified: string;
  readonly note: string;
  readonly weekEnding: string;
  readonly milestone: string;
  readonly plannedDate: string;
  readonly forecastDate: string;
  readonly certifiedDate: string;
  readonly state: string;
  readonly number: string;
  readonly period: string;
  readonly dataDate: string;
  readonly hash: string;
  readonly project: string;
  readonly licence: string;
  readonly notHeld: string;
  readonly noIdentity: string;
  readonly missing: string;
  readonly certifiedLater: string;
  readonly lateNote: string;
  readonly comma: string;
  readonly parties: Partial<Readonly<Record<PartyType, string>>>;
  readonly states: Readonly<Record<Milestone['status'], string>>;
  readonly fields: Readonly<Record<ReportField, string>>;
}

export const EXPORT_TEXTS: Readonly<Record<ExportLocale, Texts>> = {
  en: {
    title: 'Progress report',
    curve: 'Weekly curve',
    milestones: 'Milestones',
    code: 'Code',
    workPackage: 'Work package',
    weight: 'Weight',
    planned: 'Planned',
    claimed: 'Claimed',
    certified: 'Certified',
    note: 'Note',
    weekEnding: 'Week ending',
    milestone: 'Milestone',
    plannedDate: 'Planned date',
    forecastDate: 'Forecast date',
    certifiedDate: 'Certified on',
    state: 'State',
    number: 'Report',
    period: 'Period',
    dataDate: 'Data date',
    hash: 'Snapshot fingerprint',
    project: 'Project',
    licence: 'trade licence',
    notHeld: 'not held',
    noIdentity: 'The project and the companies were not sealed with this report.',
    missing: 'Not in this report',
    certifiedLater: 'Some certified figures were decided after the data date; the rows are marked.',
    lateNote: 'Certified after the data date',
    comma: ', ',
    parties: {
      developer: 'Developer',
      pmc: 'Project manager',
      lead_consultant: 'Lead consultant',
      mep_consultant: 'MEP consultant',
      supervision_consultant: 'Supervision consultant',
      main_contractor: 'Main contractor',
    },
    states: { upcoming: 'Upcoming', overdue: 'Overdue', certified: 'Certified' },
    fields: {
      'project.name': 'Project name',
      'project.code': 'Project code',
      'project.parties': 'Companies',
      'project.licence_numbers': 'Trade licence numbers',
      'project.plot_number': 'Plot number',
      'project.area': 'Area',
      'project.permit_reference': 'Permit reference',
      'project.registration_reference': 'Registration reference',
      'report.number': 'Report number',
      'report.period': 'Period',
      'report.data_date': 'Data date',
      'report.snapshot_hash': 'Snapshot fingerprint',
      'summary.overall': 'Overall progress',
      'summary.planned': 'Planned progress',
      packages: 'Work packages',
      series: 'Weekly curve',
      milestones: 'Milestones',
      daily_report: 'Daily report',
      delays: 'Delays',
      photos: 'Photographs',
      inspections: 'Inspections',
    },
  },
  ar: {
    title: 'تقرير التقدم',
    curve: 'المنحنى الأسبوعي',
    milestones: 'المراحل الرئيسية',
    code: 'الرمز',
    workPackage: 'حزمة العمل',
    weight: 'الوزن',
    planned: 'المخطط',
    claimed: 'المطالب به',
    certified: 'المعتمد',
    note: 'ملاحظة',
    weekEnding: 'نهاية الأسبوع',
    milestone: 'المرحلة',
    plannedDate: 'التاريخ المخطط',
    forecastDate: 'التاريخ المتوقع',
    certifiedDate: 'تاريخ الاعتماد',
    state: 'الحالة',
    number: 'التقرير',
    period: 'الفترة',
    dataDate: 'تاريخ البيانات',
    hash: 'بصمة النسخة المثبتة',
    project: 'المشروع',
    licence: 'الرخصة التجارية',
    notHeld: 'غير مسجلة',
    noIdentity: 'لم يُثبَّت اسم المشروع والشركات مع هذا التقرير.',
    missing: 'غير وارد في هذا التقرير',
    certifiedLater: 'اعتُمدت بعض الأرقام بعد تاريخ البيانات، والأسطر المعنية مؤشرة.',
    lateNote: 'اعتُمد بعد تاريخ البيانات',
    comma: '، ',
    parties: {
      developer: 'المطور',
      pmc: 'مدير المشروع',
      lead_consultant: 'الاستشاري الرئيسي',
      mep_consultant: 'استشاري الأعمال الكهروميكانيكية',
      supervision_consultant: 'استشاري الإشراف',
      main_contractor: 'المقاول الرئيسي',
    },
    states: { upcoming: 'قادمة', overdue: 'متأخرة', certified: 'معتمدة' },
    fields: {
      'project.name': 'اسم المشروع',
      'project.code': 'رمز المشروع',
      'project.parties': 'الشركات',
      'project.licence_numbers': 'أرقام الرخص التجارية',
      'project.plot_number': 'رقم القطعة',
      'project.area': 'المنطقة',
      'project.permit_reference': 'مرجع التصريح',
      'project.registration_reference': 'مرجع التسجيل',
      'report.number': 'رقم التقرير',
      'report.period': 'الفترة',
      'report.data_date': 'تاريخ البيانات',
      'report.snapshot_hash': 'بصمة النسخة المثبتة',
      'summary.overall': 'التقدم الإجمالي',
      'summary.planned': 'التقدم المخطط',
      packages: 'حزم العمل',
      series: 'المنحنى الأسبوعي',
      milestones: 'المراحل الرئيسية',
      daily_report: 'التقرير اليومي',
      delays: 'التأخيرات',
      photos: 'الصور',
      inspections: 'عمليات الفحص',
    },
  },
};
