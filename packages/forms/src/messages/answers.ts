import type { AnswerCode } from '../answers/codes.js';
import type { BilingualText } from '../dsl/text.js';

/** Text for the person filling a form in. `{name}` is filled from the issue's `params`. */
export const ANSWER_MESSAGES: Readonly<Record<AnswerCode, BilingualText>> = {
  FIELD_UNKNOWN: { en: 'This form has no such field.', ar: 'لا يوجد هذا الحقل في النموذج.' },
  FIELD_INVALID: { en: 'This value is not valid.', ar: 'هذه القيمة غير صالحة.' },
  FIELD_TOO_LONG: { en: 'The text is too long.', ar: 'النص طويل جدًا.' },
  FIELD_OUT_OF_RANGE: {
    en: 'The value is outside the allowed range.',
    ar: 'القيمة خارج النطاق المسموح.',
  },
  FIELD_SCALE: { en: 'Too many decimal places.', ar: 'عدد المنازل العشرية أكبر من المسموح.' },
  FIELD_IN_FUTURE: {
    en: 'The date cannot be in the future.',
    ar: 'لا يمكن أن يكون التاريخ في المستقبل.',
  },
  FIELD_OPTION_UNKNOWN: { en: 'This option does not exist.', ar: 'هذا الخيار غير موجود.' },
  FIELD_OPTION_RETIRED: { en: 'This option is no longer offered.', ar: 'هذا الخيار لم يعد متاحًا.' },
  FIELD_SELECTION_COUNT: {
    en: 'Choose the allowed number of options.',
    ar: 'اختر العدد المسموح من الخيارات.',
  },
  FIELD_ATTACHMENT_COUNT: {
    en: 'Attach the allowed number of files.',
    ar: 'أرفق العدد المسموح من الملفات.',
  },
  FIELD_NOT_ALLOWED: {
    en: 'This is not allowed for this field.',
    ar: 'هذا غير مسموح في هذا الحقل.',
  },
  FIELD_REQUIRED: { en: 'This field is required.', ar: 'هذا الحقل مطلوب.' },
  FIELD_NOTE_REQUIRED: { en: 'Add a note.', ar: 'أضف ملاحظة.' },
  FIELD_HIDDEN: { en: 'A hidden field has a value.', ar: 'يوجد قيمة في حقل مخفي.' },
  FIELD_EXPRESSION: { en: 'This value could not be calculated.', ar: 'تعذّر حساب هذه القيمة.' },
  BIDI_CONTROL: {
    en: 'The text contains a hidden direction control character.',
    ar: 'يحتوي النص على رمز خفي للتحكم في الاتجاه.',
  },
  ROWS_TOO_MANY: {
    en: 'Too many rows. The limit is {limit}.',
    ar: 'عدد الصفوف كبير. الحد هو {limit}.',
  },
  ROWS_TOO_FEW: {
    en: 'Too few rows. The minimum is {limit}.',
    ar: 'عدد الصفوف قليل. الحد الأدنى هو {limit}.',
  },
  ROW_ID_DUPLICATE: { en: 'Two rows share one identifier.', ar: 'يوجد صفان بنفس المعرّف.' },
  RULE_FAILED: { en: 'A check on this form failed.', ar: 'لم يتحقق أحد شروط النموذج.' },
  ISSUES_TRUNCATED: {
    en: 'Only the first {limit} problems are listed. There are more.',
    ar: 'تُعرض أول {limit} من المشكلات فقط، وهناك المزيد.',
  },
  ANSWERS_TOO_LARGE: { en: 'The answers are too large.', ar: 'حجم الإجابات أكبر من المسموح.' },
};
