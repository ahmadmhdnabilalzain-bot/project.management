import { z } from 'zod';

declare const signInBrand: unique symbol;

/**
 * A sign-in the auth layer has just verified, before the platform knows an identity for it
 * (ADR-0011 D1, D7): what an invitation is accepted with. Branded like `VerifiedPrincipal`, so
 * no request body can stand in for one. `verifiedAddress` is null unless the identity provider
 * says it has verified the address.
 */
export interface VerifiedSignIn {
  readonly [signInBrand]: true;
  readonly issuer: string;
  readonly subject: string;
  readonly verifiedAddress: string | null;
}

const signInSchema = z.object({
  issuer: z.string().min(1),
  subject: z.string().min(1),
  verifiedAddress: z.string().min(1).nullable(),
});

/** Only the auth layer and tests may call it (`identity-linking.architecture.test.ts`). */
export function createVerifiedSignIn(verified: {
  readonly issuer: string;
  readonly subject: string;
  readonly verifiedAddress: string | null;
}): VerifiedSignIn {
  return signInSchema.parse(verified) as VerifiedSignIn;
}
