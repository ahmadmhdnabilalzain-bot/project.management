import type { Notice } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

const TONES: Record<Notice['status'], BadgeTone> = {
  open: 'info',
  replied: 'success',
  withdrawn: 'neutral',
};

export function NoticeStatusBadge({ notice }: { readonly notice: Notice }) {
  const { t } = useTranslation('commercial-terms');
  if (notice.overdue) return <Badge tone="warning">{t('status.overdue')}</Badge>;
  return <Badge tone={TONES[notice.status]}>{t(`status.${notice.status}`)}</Badge>;
}
