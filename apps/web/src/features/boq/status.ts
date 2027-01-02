import type { BoqBillSummary } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui/badge';

export const STATUS_TONES = {
  draft: 'neutral',
  submitted: 'info',
  returned: 'warning',
  approved: 'success',
  superseded: 'neutral',
} as const satisfies Record<BoqBillSummary['status'], BadgeTone>;
