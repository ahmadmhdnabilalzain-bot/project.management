import { z } from 'zod';

declare const verifiedBrand: unique symbol;

/**
 * The person behind a sign-in the auth layer has verified (signature, issuer, audience,
 * expiry; ADR-0011). It is a branded type: code outside this module cannot build one from
 * plain strings, so a service that asks for a `VerifiedPrincipal` knows the identity came
 * from a proven login and not from a request body.
 *
 * Two different ids, never interchangeable (ADR-0011 D7): `identityId` is the platform's
 * global identity (one person across tenants, a row of `identity`); `keycloakSubject` is the
 * identity provider's own subject for that person. Tenant data links to `identityId`.
 */
export interface VerifiedPrincipal {
  readonly [verifiedBrand]: true;
  readonly identityId: string;
  readonly keycloakSubject: string;
}

const uuidSchema = z.uuid().transform((value) => value.toLowerCase());

/**
 * Builds a principal from ids the caller has ALREADY verified. Only the auth layer (the
 * ADR-0011 session module) and tests may call it; `identity-linking.architecture.test.ts`
 * fails if any other source file does. Throws when either id is not a UUID.
 */
export function createVerifiedPrincipal(verified: {
  readonly identityId: string;
  readonly keycloakSubject: string;
}): VerifiedPrincipal {
  return {
    identityId: uuidSchema.parse(verified.identityId),
    keycloakSubject: uuidSchema.parse(verified.keycloakSubject),
  } as VerifiedPrincipal;
}
