import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTypes, useHeldCompanies, useStaffRoles } from './queries';

interface Named {
  readonly nameEn: string;
  readonly nameAr: string;
}

/** The catalogue's and the companies' names in the reader's language, and dates. */
export function usePaperWords() {
  const { i18n } = useTranslation();
  const format = useFormatters();
  const types = useDocumentTypes();
  const roles = useStaffRoles();
  const companies = useHeldCompanies();
  const isArabic = i18n.language === 'ar';
  const named = (entry: Named | undefined) =>
    (entry && (isArabic ? entry.nameAr : entry.nameEn)) ?? '';
  return {
    types: types.data ?? [],
    roles: roles.data ?? [],
    companies: companies.data ?? [],
    named,
    typeName: (id: string) => named(types.data?.find((type) => type.id === id)),
    typeByCode: (code: string) => named(types.data?.find((type) => type.code === code)),
    roleName: (id: string | null) => named(roles.data?.find((role) => role.id === id)),
    companyName: (id: string) => {
      const company = companies.data?.find((each) => each.organisationId === id);
      if (company === undefined) return '';
      return isArabic ? (company.nameAr ?? company.name) : company.name;
    },
    day: (date: string | null) => (date === null ? '—' : format.date(new Date(date))),
  };
}
