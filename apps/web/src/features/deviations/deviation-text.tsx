import type { DeviationStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import './locale-types';

const TONES: Record<DeviationStatus, BadgeTone> = {
  raised: 'info',
  under_assessment: 'info',
  awaiting_owner: 'warning',
  accepted: 'success',
  rejected: 'danger',
  ratified_as_variation: 'success',
  closed: 'neutral',
  withdrawn: 'neutral',
  superseded: 'neutral',
};

export function DeviationStatusBadge({ status }: { readonly status: DeviationStatus }) {
  const { t } = useTranslation('deviations');
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}
