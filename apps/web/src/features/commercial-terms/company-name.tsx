import type { NoticeCompany } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

/** The companies by their name in the reader's language, each kept in its own direction. */
export function CompanyNames({ companies }: { readonly companies: readonly NoticeCompany[] }) {
  const { i18n } = useTranslation();
  const name = (company: NoticeCompany) =>
    (i18n.language === 'ar' ? company.nameAr : null) ?? company.name;
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {companies.map((company) => (
        <bdi key={company.participantId}>{name(company)}</bdi>
      ))}
    </span>
  );
}
