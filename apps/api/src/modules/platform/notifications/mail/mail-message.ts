import type { NotificationClass, NotificationLocale } from '../domain/notification-class.js';
import type { RecordPresentation } from '../ports.js';

/**
 * The words of a notification mail (ADR-0015 D6). It says that something waits, or was answered,
 * and links to it. Only what is listed here leaves the platform: never the record's title, a
 * person's name, a comment, a file or an amount.
 */
export type MailFacts = Pick<
  RecordPresentation,
  'typeLabel' | 'reference' | 'projectName' | 'status' | 'dueDate' | 'deepLink'
>;

interface Words {
  readonly waiting: string;
  readonly told: string;
  readonly project: string;
  readonly status: string;
  readonly due: string;
  readonly open: string;
  readonly footer: string;
}

const CATALOGUE: Readonly<Record<NotificationLocale, Words>> = {
  en: {
    waiting: 'Something waits for you',
    told: 'There is news on your work',
    project: 'Project',
    status: 'Status',
    due: 'Due',
    open: 'Open it after signing in',
    footer: 'This message holds no documents. Do not reply to it.',
  },
  ar: {
    waiting: 'هناك ما ينتظرك',
    told: 'هناك جديد في عملك',
    project: 'المشروع',
    status: 'الحالة',
    due: 'تاريخ الاستحقاق',
    open: 'افتحه بعد تسجيل الدخول',
    footer: 'هذه الرسالة لا تحتوي على مستندات. لا ترد عليها.',
  },
};

const WAITS: ReadonlySet<NotificationClass> = new Set([
  'assignment',
  'deadline',
  'safety_critical',
]);

/** Keeps a Latin reference or a link in its own order inside Arabic text. */
const isolate = (value: string): string => `\u2068${value}\u2069`;

/** A value from a record may not start a line of its own, in the subject least of all. */
const oneLine = (value: string): string => value.replace(/\p{Cc}+|[\u2028\u2029]/gu, ' ').trim();

/** `null` when the link is not a path of our own application: then nothing is sent. */
export function linkOf(appUrl: string, deepLink: string): string | null {
  const url = URL.parse(deepLink, appUrl);
  return deepLink.startsWith('/') && url !== null && url.origin === new URL(appUrl).origin
    ? url.href
    : null;
}

export function notificationMail(input: {
  readonly locale: NotificationLocale;
  readonly class: NotificationClass;
  readonly facts: MailFacts;
  readonly link: string;
}): { readonly subject: string; readonly text: string } {
  const { locale, facts, link } = input;
  const words = CATALOGUE[locale];
  const headline = WAITS.has(input.class) ? words.waiting : words.told;
  const value = (text: string): string =>
    locale === 'ar' ? isolate(oneLine(text)) : oneLine(text);
  const due =
    facts.dueDate === null
      ? []
      : [
          `${words.due}: ${value(
            new Intl.DateTimeFormat(`${locale}-AE-u-nu-latn`, {
              dateStyle: 'long',
              timeZone: 'Asia/Dubai',
            }).format(new Date(facts.dueDate)),
          )}`,
        ];
  const record = `${value(facts.typeLabel)} ${value(facts.reference)}`;
  return {
    subject: `${headline}: ${record}`,
    text: [
      `${headline}.`,
      '',
      record,
      `${words.project}: ${value(facts.projectName)}`,
      `${words.status}: ${value(facts.status)}`,
      ...due,
      '',
      `${words.open}:`,
      value(link),
      '',
      words.footer,
    ].join('\n'),
  };
}
