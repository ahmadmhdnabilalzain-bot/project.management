import type { Headcount } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

/** What companies and trades are called, from the headcount every party may read. */
export function useNames(headcount: Headcount | undefined) {
  const { t, i18n } = useTranslation('attendance');
  const pick = (name: { nameEn: string | null; nameAr: string | null } | undefined) =>
    (i18n.resolvedLanguage === 'ar' ? name?.nameAr : null) ?? name?.nameEn ?? null;
  const companies = headcount?.companies ?? [];
  const trades = companies.flatMap((company) => company.trades);

  return {
    company: (organisationId: string | null): string =>
      pick(companies.find((company) => company.organisationId === organisationId)) ??
      t('names.otherCompany'),
    trade: (tradeCode: string | null): string =>
      tradeCode === null
        ? t('names.otherTrades')
        : (pick(trades.find((trade) => trade.tradeCode === tradeCode)) ?? tradeCode),
  };
}

export type Names = ReturnType<typeof useNames>;
