import type { EotStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import './locale-types';

const TONES: Record<EotStatus, BadgeTone> = {
  draft: 'neutral',
  notice_served: 'info',
  submitted: 'info',
  under_assessment: 'info',
  determined: 'info',
  awaiting_owner: 'warning',
  accepted: 'success',
  rejected: 'danger',
  returned: 'warning',
  withdrawn: 'neutral',
};

export function ClaimStatusBadge({ status }: { readonly status: EotStatus }) {
  const { t } = useTranslation('eot');
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}
