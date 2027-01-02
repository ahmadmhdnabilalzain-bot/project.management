import { useLanguage } from '../../i18n/use-language';

interface Named {
  readonly organisationName: string;
  readonly organisationNameAr: string | null;
}

/** The company's Arabic name when the reader reads Arabic and it has one. */
export function useCompanyName() {
  const language = useLanguage();
  return (company: Named) =>
    (language === 'ar' ? company.organisationNameAr : null) ?? company.organisationName;
}
