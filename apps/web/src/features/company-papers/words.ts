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
    /** Every company a record names, the ones that left the project included. */
    companies: companies.data ?? [],
    /** The ones a new record can be made for. */
    currentCompanies: (companies.data ?? []).filter((company) => company.current),
    /** A read behind the names failed: say so, rather than show blanks. */
    failure: types.error ?? roles.error ?? companies.error,
    retry: () => {
      void types.refetch();
      void roles.refetch();
      void companies.refetch();
    },
    named,
    typeName: (id: string) => named(types.data?.find((type) => type.id === id)),
    typeByCode: (code: string) => named(types.data?.find((type) => type.code === code)),
    roleName: (id: string | null) => named(roles.data?.find((role) => role.id === id)),
    companyName: (id: string) => {
      const company = companies.data?.find((each) => each.organisationId === id);
      if (company === undefined) return '';
      return isArabic ? (company.nameAr ?? company.name) : company.name;
    },
    licenceExpiry: (organisationId: string) =>
      companies.data?.find((each) => each.organisationId === organisationId)?.licenceExpiry ?? null,
    /** The company has left the project: what is held stays readable and takes no change. */
    hasLeft: (organisationId: string) =>
      companies.data?.some((each) => each.organisationId === organisationId && !each.current) ??
      false,
    day: (date: string | null) => (date === null ? '—' : format.date(new Date(date))),
  };
}
