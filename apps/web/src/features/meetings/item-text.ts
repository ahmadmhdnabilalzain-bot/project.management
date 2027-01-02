import type { Language } from '../../i18n/resources';

/** A record's text is kept in the language it was written in, told by its letters. */
export const asText = (value: string): { textEn: string | null; textAr: string | null } =>
  /[؀-ۿ]/.test(value) ? { textEn: null, textAr: value } : { textEn: value, textAr: null };

/** In the reader's language, or in the one it was written in. */
export const textOf = (
  item: { readonly textEn: string | null; readonly textAr: string | null },
  language: Language,
): string =>
  (language === 'ar' ? (item.textAr ?? item.textEn) : (item.textEn ?? item.textAr)) ?? '';
