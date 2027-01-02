import type { Delivery, DeliverySummary, InspectionNode } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { BadgeTone } from '../../components/ui';

/** The one word a delivery is listed under: a late one is still expected. */
export type Standing = DeliverySummary['status'] | 'late';

export const standingOf = ({ status, late }: Pick<DeliverySummary, 'status' | 'late'>): Standing =>
  late ? 'late' : status;

export const STANDING_TONE: Readonly<Record<Standing, BadgeTone>> = {
  expected: 'info',
  late: 'warning',
  received: 'success',
  cancelled: 'neutral',
};

/** Names in the reader's language where the record has one, else the English. */
export function useNames() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const name = (of: { readonly nameEn: string; readonly nameAr: string | null }) =>
    isArabic ? (of.nameAr ?? of.nameEn) : of.nameEn;
  const path = ({ parents, ...node }: InspectionNode) =>
    [...parents, node].map((part) => `${part.code} · ${name(part)}`).join(' / ');
  const material = (
    of: Omit<NonNullable<NonNullable<Delivery['lines'][number]['material']>['submittal']>, 'id'>,
  ) =>
    [of.ref, (isArabic ? of.titleAr : of.titleEn) ?? of.titleEn ?? of.titleAr]
      .filter(Boolean)
      .join(' · ');
  return { name, path, material };
}
