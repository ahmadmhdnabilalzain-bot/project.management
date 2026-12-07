import { z } from 'zod';
import { canonicalizeJson } from './canonical-json.js';

/**
 * The one shape a queue carries (ADR-0013 D3). The relay builds and signs one per
 * subscribed consumer; the consumer wrapper parses it first, then verifies the
 * signature before it trusts any field, including `tenantId`.
 */
export const eventEnvelopeSchema = z.strictObject({
  eventId: z.uuid(),
  eventType: z.string().max(128),
  consumer: z.string().min(1).max(128),
  tenantId: z.uuid(),
  projectId: z.uuid().nullable(),
  aggregateType: z.string().max(64),
  aggregateId: z.uuid(),
  aggregateVersion: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  correlationId: z.string().min(1).max(128),
  causationId: z.string().max(128).nullable(),
  traceparent: z.string().max(256).nullable(),
  tracestate: z.string().max(512).nullable(),
  actor: z.strictObject({
    type: z.enum(['user', 'organisation', 'device', 'system']),
    id: z.uuid().nullable(),
  }),
  rulePackVersion: z.string().max(64).nullable(),
  payload: z.record(z.string(), z.unknown()),
  kid: z.string().min(1).max(64),
  sig: z.string().min(1).max(256),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type UnsignedEventEnvelope = Omit<EventEnvelope, 'sig'>;

/** The bytes that are signed: the envelope without `sig`, in RFC 8785 canonical form. */
export function envelopeSigningInput(envelope: UnsignedEventEnvelope): Uint8Array {
  return new TextEncoder().encode(canonicalizeJson(envelope));
}
