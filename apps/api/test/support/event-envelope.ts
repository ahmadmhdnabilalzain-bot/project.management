/** A valid, unsigned `workflow.closed.v1` envelope for consumer tests. */
import type { EnvelopeFields } from '../../src/platform/events/envelope.js';

export const workflowClosedEnvelope = (
  overrides: Partial<EnvelopeFields> = {},
): EnvelopeFields => ({
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'workflow.closed.v1',
  consumer: 'document-control.submittal-outcome',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectId: null,
  aggregateType: 'workflow_instance',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 1,
  occurredAt: '2026-12-07T11:59:00.000Z',
  correlationId: 'req-1',
  causationId: null,
  traceparent: null,
  tracestate: null,
  actor: { type: 'system', id: null },
  rulePackVersion: null,
  payload: {
    workflow_instance_id: '33333333-3333-4333-8333-333333333333',
    record_ref: { type: 'submittal', id: '44444444-4444-4444-8444-444444444444' },
    template_key: '02.submittal_review',
    outcome: 'approved',
    cycle: 1,
  },
  ...overrides,
});
