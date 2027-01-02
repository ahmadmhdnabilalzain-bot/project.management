import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import type { Security } from './securities';

const SOON_DAYS = 30;

/** Where a record stands today: ended, expired, about to expire, or in force. */
export function StandingBadge({ item }: { readonly item: Pick<Security, 'status' | 'daysLeft'> }) {
  const { t } = useTranslation('securities');
  if (item.status !== 'active') return <Badge tone="neutral">{t(`status.${item.status}`)}</Badge>;
  if (item.daysLeft < 0) return <Badge tone="danger">{t('status.expired')}</Badge>;
  if (item.daysLeft === 0) return <Badge tone="warning">{t('status.expiresToday')}</Badge>;
  if (item.daysLeft <= SOON_DAYS) {
    return <Badge tone="warning">{t('status.expiresIn', { count: item.daysLeft })}</Badge>;
  }
  return <Badge tone="success">{t('status.active')}</Badge>;
}

export function ShortBadge() {
  const { t } = useTranslation('securities');
  return <Badge tone="warning">{t('status.short')}</Badge>;
}
