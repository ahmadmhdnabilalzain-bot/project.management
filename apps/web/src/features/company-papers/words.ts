import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTypes, useHeldCompanies, useStaffRoles } from './queries';

interface Named {
  readonly nameEn: string;
  readonly nameAr: string;
}

/** The catalogue's names in the reader's language, and dates. Every signed-in member reads these. */
export function useTypeWords() {
  const { i18n } = useTranslation();
  const format = useFormatters();
  const types = useDocumentTypes();
  const isArabic = i18n.language === 'ar';
  const named = (entry: Named | undefined) =>
    (entry && (isArabic ? entry.nameAr : entry.nameEn)) ?? '';
  return {
    isArabic,
    types: types.data ?? [],
    typesQuery: types,
    named,
    typeName: (id: string) => named(types.data?.find((type) => type.id === id)),
    typeByCode: (code: string) => named(types.data?.find((type) => type.code === code)),
    day: (date: string | null) => (date === null ? '—' : format.date(new Date(date))),
  };
}

/** The same with the companies and the jobs, which only those who hold papers read. */
export function usePaperWords() {
  const { typesQuery, ...words } = useTypeWords();
  const roles = useStaffRoles();
  const companies = useHeldCompanies();
  return {
    ...words,
    roles: roles.data ?? [],
    /** Every company a record names, the ones that left the project included. */
    companies: companies.data ?? [],
    /** The ones a new record can be made for. */
    currentCompanies: (companies.data ?? []).filter((company) => company.current),
    /** A read behind the names failed: say so, rather than show blanks. */
    failure: typesQuery.error ?? roles.error ?? companies.error,
    retry: () => {
      void typesQuery.refetch();
      void roles.refetch();
      void companies.refetch();
    },
    roleName: (id: string | null) => words.named(roles.data?.find((role) => role.id === id)),
    companyName: (id: string) => {
      const company = companies.data?.find((each) => each.organisationId === id);
      if (company === undefined) return '';
      return words.isArabic ? (company.nameAr ?? company.name) : company.name;
    },
    licenceExpiry: (organisationId: string) =>
      companies.data?.find((each) => each.organisationId === organisationId)?.licenceExpiry ?? null,
    /** The company has left the project: what is held stays readable and takes no change. */
    hasLeft: (organisationId: string) =>
      companies.data?.some((each) => each.organisationId === organisationId && !each.current) ??
      false,
  };
}
