import type { SnagStatus } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

export const SNAG_TONE: Record<SnagStatus, BadgeTone> = {
  open: 'warning',
  assigned: 'info',
  rectified: 'info',
  verified: 'info',
  accepted: 'success',
};
