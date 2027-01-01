import type { BlockerResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

const TONE: Readonly<Record<BlockerResponse['status'], BadgeTone>> = {
  open: 'info',
  resolved: 'warning',
  closed: 'success',
  cancelled: 'neutral',
};

export function StatusBadge({ status }: { readonly status: BlockerResponse['status'] }) {
  const { t } = useTranslation('blockers');
  return <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>;
}
