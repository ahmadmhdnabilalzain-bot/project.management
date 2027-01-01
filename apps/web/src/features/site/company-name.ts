import type { SiteCompanyListResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

export function useCompanyName(companies: SiteCompanyListResponse['items'] | undefined) {
  const { t, i18n } = useTranslation('site');
  return (organisationId: string) => {
    const found = companies?.find((one) => one.organisationId === organisationId);
    if (!found) return t('weather.unknownCompany');
    return i18n.resolvedLanguage === 'ar' ? (found.nameAr ?? found.nameEn) : found.nameEn;
  };
}
