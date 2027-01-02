import type { PtwStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { BadgeTone } from '../../components/ui';

export const PERMIT_PATH = '/projects/$projectId/permits/$permitId';

export const STATUS_TONE: Record<PtwStatus, BadgeTone> = {
  requested: 'neutral',
  pending_checks: 'info',
  rejected: 'warning',
  issued: 'info',
  authorised: 'info',
  active: 'success',
  renewal_due: 'warning',
  suspended: 'danger',
  expired: 'neutral',
  closed: 'neutral',
};

/** A company's name in the reader's language where it has one, else the English. */
export function useCompanyName() {
  const { i18n } = useTranslation();
  return ({ en, ar }: { readonly en: string; readonly ar: string | null }) =>
    i18n.resolvedLanguage === 'ar' ? (ar ?? en) : en;
}
