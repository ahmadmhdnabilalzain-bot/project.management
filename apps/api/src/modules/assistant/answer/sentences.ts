/** Every sentence the assistant can say by itself. The model chooses, our code writes. */
import type { Bilingual } from '../../../platform/assistant-tools/tool.js';

export const DECLINES = [
  'read_only',
  'general_knowledge',
  'other_project',
  'not_available',
] as const;
export type Decline = (typeof DECLINES)[number];

export type NoticeCode = Decline | 'dont_know' | 'could_not_read' | 'withheld' | 'truncated';

export const NOTICES: Readonly<Record<Exclude<NoticeCode, 'withheld' | 'truncated'>, Bilingual>> = {
  read_only: {
    en: 'I can only read. Please make the change on the record’s own page in the app.',
    ar: 'أنا أقرأ فقط. يرجى إجراء التغيير من صفحة السجل نفسه في التطبيق.',
  },
  general_knowledge: {
    en: 'I can only answer from what is registered in this project.',
    ar: 'لا أجيب إلا مما هو مسجل في هذا المشروع.',
  },
  other_project: {
    en: 'I answer for the project you have open. Open the other project to ask about it.',
    ar: 'أجيب عن المشروع المفتوح فقط. يرجى فتح المشروع الآخر للسؤال عنه.',
  },
  not_available: {
    en: 'That information is not available to me yet.',
    ar: 'هذه المعلومات غير متاحة لي بعد.',
  },
  dont_know: {
    en: 'I do not know. I found nothing in this project’s records that answers this.',
    ar: 'لا أعرف. لم أجد في سجلات هذا المشروع ما يجيب عن ذلك.',
  },
  could_not_read: {
    en: 'Some records could not be read, so this answer may be incomplete. Please try again.',
    ar: 'تعذرت قراءة بعض السجلات، وقد تكون هذه الإجابة ناقصة. يرجى المحاولة مرة أخرى.',
  },
};

export const withheldNotice = (count: number): Bilingual => ({
  en: `Records above the AI classification limit, not used: ${count}. You can open them in the app.`,
  ar: `سجلات تتجاوز حد التصنيف للذكاء الاصطناعي ولم تُستخدم: ${count}. يمكنك فتحها في التطبيق.`,
});

export const truncatedNotice = (shown: number): Bilingual => ({
  en: `Only ${shown} were looked at, and there are more. Ask a narrower question for the others.`,
  ar: `اطُّلع على ${shown} فقط وهناك المزيد. اطرح سؤالاً أضيق للاطلاع على الباقي.`,
});

/** The dates and times of an answer are the site's. */
const asOfText = (at: Date, locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Dubai',
  }).format(at);

export const nothingRecorded = (scope: Bilingual, asOf: Date): Bilingual => ({
  en: `Nothing is recorded for ${scope.en} that you can see (as of ${asOfText(asOf, 'en-GB')}). If you expect something, it may not have been entered yet.`,
  ar: `لا يوجد ما يمكنك الاطلاع عليه مسجلاً بخصوص ${scope.ar} (حتى ${asOfText(asOf, 'ar-AE-u-nu-latn')}). إذا كنت تتوقع وجود شيء، فقد لا يكون قد أُدخل بعد.`,
});
