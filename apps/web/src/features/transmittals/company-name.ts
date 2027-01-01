import { useTranslation } from 'react-i18next';

interface Named {
  readonly name: string;
  readonly nameAr: string | null;
}

/** A company by its Arabic name on an Arabic screen, where it has one. */
export function useCompanyName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.language.startsWith('ar');
  return ({ name, nameAr }: Named): string => (isArabic && nameAr ? nameAr : name);
}
