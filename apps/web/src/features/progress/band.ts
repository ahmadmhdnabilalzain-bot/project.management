import type { ProgressFigures } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui/badge';

export const BAND_TONE = {
  on_track: 'success',
  at_risk: 'warning',
  late: 'danger',
} as const satisfies Record<NonNullable<ProgressFigures['band']>, BadgeTone>;
