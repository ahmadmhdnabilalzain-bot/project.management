import type { BackChargeStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';

const TONES = {
  raised: 'neutral',
  notified: 'warning',
  disputed: 'danger',
  agreed: 'success',
  withdrawn: 'neutral',
} as const;

export function StatusBadge({ status }: { readonly status: BackChargeStatus }) {
  const { t } = useTranslation('subcontracts');
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}
