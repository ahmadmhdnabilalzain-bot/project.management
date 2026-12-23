import { z } from 'zod';
import { ACR_LEVELS } from '../../../platform/authz/step-up.js';

/** The single-use record created at login start (ADR-0011 D1). Secrets here live in the store only. */
export const loginTransactionSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(43),
  returnTo: z.string().startsWith('/'),
  createdAt: z.number().int().nonnegative(),
  ipHash: z.string(),
  /** Hash of the session this sign-in replaces. */
  replaces: z.string().optional(),
  /** Set when this sign-in raises the session it replaces: the level asked, and whose it is. */
  stepUp: z.object({ acr: z.enum(ACR_LEVELS), sub: z.string().min(1) }).optional(),
  /** Set when this sign-in accepts an invitation. The token itself is not kept. */
  invitation: z.object({ tenantId: z.uuid(), tokenHash: z.string().length(64) }).optional(),
});
export type LoginTransaction = z.infer<typeof loginTransactionSchema>;

/** Seconds a login transaction and its cookie live. */
export const LOGIN_TRANSACTION_TTL_SECONDS = 600;
