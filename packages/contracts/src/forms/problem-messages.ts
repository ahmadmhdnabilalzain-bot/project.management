import { PROBLEM_CODES } from '../problem.js';

/**
 * What a person reads for each problem code of the forms builder. The API answers with the code
 * and an English `detail`; a client shows the text of its language (conventions §7.6).
 */
export const FORM_PROBLEM_MESSAGES = {
  [PROBLEM_CODES.formDefinitionInvalid]: {
    en: 'The form cannot be published yet. Fix the problems listed and try again.',
    ar: 'لا يمكن نشر النموذج بعد. صحّح الأخطاء المذكورة ثم أعد المحاولة.',
  },
  [PROBLEM_CODES.formKeyTaken]: {
    en: 'Another form already uses this key.',
    ar: 'يوجد نموذج آخر يستخدم هذا المعرّف.',
  },
  [PROBLEM_CODES.formVersionNotPublished]: {
    en: 'Only a published version can be retired.',
    ar: 'لا يمكن إيقاف إلا إصدار منشور.',
  },
  [PROBLEM_CODES.formVersionRevoked]: {
    en: 'This version is revoked, and a revoked version cannot change again.',
    ar: 'هذا الإصدار ملغى، ولا يمكن تغيير الإصدار الملغى مرة أخرى.',
  },
  [PROBLEM_CODES.formSubmissionLocked]: {
    en: 'This form has been submitted and no longer changes. Correct it to make a new revision.',
    ar: 'تم تقديم هذا النموذج ولم يعد قابلاً للتعديل. صحّحه لإنشاء مراجعة جديدة.',
  },
  [PROBLEM_CODES.formVersionRetired]: {
    en: 'This version of the form is no longer in use. Start a new form on the current version.',
    ar: 'هذا الإصدار من النموذج لم يعد مستخدماً. ابدأ نموذجاً جديداً على الإصدار الحالي.',
  },
} as const;
