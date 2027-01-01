import { useTranslation } from 'react-i18next';

/** A company's or a place's name in the reader's language. */
export function useLocalName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ nameEn, nameAr }: { readonly nameEn: string; readonly nameAr: string | null }) =>
    isArabic ? (nameAr ?? nameEn) : nameEn;
}
