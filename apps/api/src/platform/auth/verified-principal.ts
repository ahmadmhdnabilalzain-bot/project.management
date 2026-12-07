import { z } from 'zod';

declare const verifiedBrand: unique symbol;

/**
 * The subject of a token the auth layer has verified (signature, issuer,
 * audience, expiry; ADR-0011). It is a branded type: code outside this module
 * cannot build one from a plain string, so a service that asks for a
 * `VerifiedPrincipal` knows the identity came from a proven login and not from
 * a request body. `sub` is the lower-case Keycloak subject (a UUID).
 */
export interface VerifiedPrincipal {
  readonly [verifiedBrand]: true;
  readonly sub: string;
}

const subjectSchema = z.uuid().transform((value) => value.toLowerCase());

/**
 * Builds a principal from a subject the caller has ALREADY verified. Only the
 * auth layer (the ADR-0011 session module, once it exists) and tests may call
 * it; `verified-principal.architecture.test.ts` fails if any other source file
 * does. Throws when the subject is not a UUID.
 */
export function createVerifiedPrincipal(verifiedSubject: string): VerifiedPrincipal {
  const sub = subjectSchema.parse(verifiedSubject);
  return { sub } as VerifiedPrincipal;
}
