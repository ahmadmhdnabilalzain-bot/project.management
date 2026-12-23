import { useTranslation } from 'react-i18next';

/** A company's name in the reader's language, or the one it has. */
export function useCompanyName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return (company: { organisationName: string; organisationNameAr: string | null }): string =>
    (isArabic ? company.organisationNameAr : null) ?? company.organisationName;
}

/** A contract is called by its title, and by its reference where it has none. */
export const contractName = (contract: { title: string | null; reference: string }): string =>
  contract.title ?? contract.reference;
