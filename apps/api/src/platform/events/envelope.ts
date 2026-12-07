import {
  envelopeSigningInput,
  eventEnvelopeSchema,
  type EventEnvelope,
  type UnsignedEventEnvelope,
} from '@pm/contracts';
import type { Clock } from './clock.js';
import { EVENT_ERROR_CODES, EventError } from './errors.js';
import type { EventSigningKeys, EventVerifyKeys } from './key-port.js';

/** An envelope older than this is refused; the inbox remembers 35 days (ADR-0013 D3, D7). */
export const ENVELOPE_MAX_AGE_MS = 33 * 24 * 60 * 60 * 1000;

export type EnvelopeFields = Omit<UnsignedEventEnvelope, 'kid'>;

/**
 * Signs an envelope with the active key (relay side). `consumer` is inside the
 * signed bytes, so a valid envelope copied into another consumer's queue is refused.
 */
export async function signEnvelope(
  fields: EnvelopeFields,
  keys: EventSigningKeys,
): Promise<EventEnvelope> {
  const kid = await keys.activeKeyId();
  const unsigned: UnsignedEventEnvelope = { ...fields, kid };
  const signature = await keys.sign(kid, envelopeSigningInput(unsigned));
  return { ...unsigned, sig: Buffer.from(signature).toString('base64url') };
}

export interface VerifyContext {
  /** The consumer doing the verifying. */
  readonly consumer: string;
  readonly keys: EventVerifyKeys;
  readonly clock: Clock;
}

/**
 * Parses and verifies a job's data (consumer side). Nothing in the envelope,
 * including `tenantId`, is trusted until the signature has checked out. A failed
 * check is never retried (ADR-0013 D5).
 */
export async function verifyEnvelope(raw: unknown, context: VerifyContext): Promise<EventEnvelope> {
  const parsed = eventEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new EventError(EVENT_ERROR_CODES.invalidEnvelopeSignature, { cause: parsed.error });
  }
  const { sig, ...unsigned } = parsed.data;
  const signature = Buffer.from(sig, 'base64url');
  const valid = await context.keys.verify(unsigned.kid, envelopeSigningInput(unsigned), signature);
  if (!valid) {
    throw new EventError(EVENT_ERROR_CODES.invalidEnvelopeSignature);
  }
  if (unsigned.consumer !== context.consumer) {
    throw new EventError(EVENT_ERROR_CODES.envelopeConsumerMismatch);
  }
  const ageMs = context.clock.now().getTime() - Date.parse(unsigned.occurredAt);
  if (ageMs > ENVELOPE_MAX_AGE_MS) {
    throw new EventError(EVENT_ERROR_CODES.envelopeTooOld);
  }
  return parsed.data;
}
