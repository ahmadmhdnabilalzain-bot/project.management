import { z } from 'zod';
import { calendarDate, line, token } from './fields.js';

/**
 * The electronic signature a decision carries, taken from its stored row. A document that is
 * given none claims none.
 */
export const signedDecision = z.strictObject({
  signerName: line(120),
  signerPosition: line(120),
  signedOn: calendarDate,
  /** Time of day in the Emirates, `HH:MM`. */
  signedAt: z.iso.time({ precision: -1 }),
  /** The start of the hash of the sealed evidence: enough to find the record. */
  reference: token(16),
});
export type SignedDecision = z.output<typeof signedDecision>;
