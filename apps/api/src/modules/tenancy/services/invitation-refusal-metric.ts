import { metrics, type Meter } from '@opentelemetry/api';
import type { InvitationRefusalReason } from '../../../platform/auth/invitation.js';
import { createCounter } from '../../../platform/telemetry/metrics/instruments.js';

/** `pm.auth.invitation.refused` counts every refusal, a known invitation or not. */
export function createInvitationRefusalRecorder(
  meter: Meter = metrics.getMeter('pm.auth'),
): (reason: InvitationRefusalReason) => void {
  const counter = createCounter(meter, 'pm.auth.invitation.refused');
  return (reason) => {
    counter.add(1, { 'pm.invitation.refusal': reason });
  };
}
