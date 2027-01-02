import type { IncidentStatus } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

export const INCIDENT_PATH = '/projects/$projectId/incidents/$incidentId';

export const STATUS_TONE: Record<IncidentStatus, BadgeTone> = {
  reported: 'warning',
  classified: 'info',
  investigating: 'info',
  actions_open: 'warning',
  closed: 'success',
  void: 'neutral',
};
