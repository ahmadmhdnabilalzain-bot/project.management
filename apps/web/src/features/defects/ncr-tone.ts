import type { NcrSeverity, NcrStatus } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

export const NCR_TONE: Record<NcrStatus, BadgeTone> = {
  draft: 'neutral',
  issued: 'danger',
  acknowledged: 'warning',
  rca_proposed: 'info',
  accepted: 'warning',
  rectified: 'info',
  re_inspection: 'info',
  closed: 'success',
  effectiveness_checked: 'success',
  void: 'neutral',
};

export const SEVERITY_TONE: Record<NcrSeverity, BadgeTone> = {
  minor: 'neutral',
  major: 'warning',
  critical: 'danger',
};
