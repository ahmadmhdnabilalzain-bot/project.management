import type { FormPlace } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

interface Bilingual {
  readonly en: string;
  readonly ar?: string | undefined;
}

/** A value the form's own rules shaped: text and numbers are said as they are, the rest never. */
export const plain = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';

/** Words a form or a project carries in two languages, in the reader's. */
export function useWords() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const words = (text: Bilingual) => (isArabic ? (text.ar ?? text.en) : text.en);
  const place = (found: FormPlace) =>
    `${found.code} · ${(isArabic ? found.nameAr : null) ?? found.nameEn}`;
  return Object.assign(words, { place });
}
