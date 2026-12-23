import type { Company } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

/** The company's name in the reader's language, where it has one in it. */
export function useCompanyName(): (company: Company) => string {
  const { i18n } = useTranslation();
  return (company) => (i18n.language === 'ar' ? company.legalNameAr : null) ?? company.legalNameEn;
}
