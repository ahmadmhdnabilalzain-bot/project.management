import type { Company, Participation } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

/** The company's name in the reader's language, where it has one in it. */
export function useCompanyName(): (company: Company) => string {
  const { i18n } = useTranslation();
  return (company) => (i18n.language === 'ar' ? company.legalNameAr : null) ?? company.legalNameEn;
}

/** The same for the company an appointment is of. */
export function useParticipantName(): (participation: Participation) => string {
  const { i18n } = useTranslation();
  return (participation) =>
    (i18n.language === 'ar' ? participation.organisationNameAr : null) ??
    participation.organisationName;
}
