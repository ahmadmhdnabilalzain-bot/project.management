import { metrics, type Meter } from '@opentelemetry/api';
import { createCounter } from '../../../platform/telemetry/metrics/instruments.js';
import type { InvitationRefusalReason } from '../../../platform/telemetry/metrics/label-sets.js';

/** The person gets one answer whatever the reason; `pm.auth.invitation.refused` counts which. */
export function createInvitationRefusalRecorder(
  meter: Meter = metrics.getMeter('pm.auth'),
): (reason: InvitationRefusalReason) => void {
  const counter = createCounter(meter, 'pm.auth.invitation.refused');
  return (reason) => {
    counter.add(1, { 'pm.invitation.refusal': reason });
  };
}
