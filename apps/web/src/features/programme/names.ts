import { useTranslation } from 'react-i18next';

interface Bilingual {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

/** The name in the reader's language, else the one that was written. */
export function useName(): (named: Bilingual) => string {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ nameEn, nameAr }) => (isArabic ? (nameAr ?? nameEn) : nameEn);
}
