import type { InspectionNode, InspectionStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { BadgeTone } from '../../components/ui';

export const STATUS_TONE: Record<InspectionStatus, BadgeTone> = {
  draft: 'neutral',
  submitted: 'info',
  scheduled: 'info',
  returned: 'warning',
  approved: 'success',
  approved_with_comments: 'warning',
  rejected: 'danger',
  cancelled: 'neutral',
};

/** Names in the reader's language where the record has one, else the English. */
export function useNames() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const name = (of: { readonly nameEn: string; readonly nameAr: string | null }) =>
    isArabic ? (of.nameAr ?? of.nameEn) : of.nameEn;
  /** "AR · Architecture / L1 · Slab": what it is part of, then the thing itself. */
  const path = ({ parents, ...node }: InspectionNode) =>
    [...parents, node].map((part) => `${part.code} · ${name(part)}`).join(' / ');
  return { name, path };
}

/** The site's clock is the UAE's, whatever the clock of the device. */
export const atSite = (day: string, time: string): string =>
  new Date(`${day}T${time}:00+04:00`).toISOString();

/** The reference of one attempt: the second one is "-R1". */
export const attemptRef = (ref: string, attemptNo: number): string =>
  attemptNo > 1 ? `${ref}-R${String(attemptNo - 1)}` : ref;
