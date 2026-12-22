import type { EnvelopeFields } from '../envelope.js';
import type { ClaimedRow } from './relay-store.js';

/** The envelope of one outbox row for one consumer. The relay and the republish command share it. */
export function envelopeFields(row: ClaimedRow, consumer: string): EnvelopeFields {
  return {
    eventId: row.id,
    eventType: row.eventType,
    consumer,
    tenantId: row.tenantId,
    projectId: row.projectId,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    aggregateVersion: row.aggregateVersion,
    occurredAt: row.occurredAt.toISOString(),
    correlationId: row.correlationId,
    causationId: row.causationId,
    traceparent: row.traceparent,
    tracestate: row.tracestate,
    actor: { type: row.actorType, id: row.actorId },
    rulePackVersion: row.rulePackVersion,
    payload: row.payload,
  };
}
