import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * Stable reasons a cryptographic operation fails. The same condition always yields the same
 * reason (Standards §5). No reason or message ever carries plaintext, key material or a ciphertext.
 */
export const CRYPTO_ERROR_REASONS = {
  /** No key provider is configured: encryption and signing are unavailable. */
  providerNotConfigured: 'PROVIDER_NOT_CONFIGURED',
  /** The development provider was selected in the production profile. Startup refuses. */
  providerRefusedInProduction: 'PROVIDER_REFUSED_IN_PRODUCTION',
  invalidKeyRef: 'INVALID_KEY_REF',
  /** The provider does not hold the wrapping key named by a wrapped key (a different root key, or a retired one). */
  unknownWrappingKey: 'UNKNOWN_WRAPPING_KEY',
  /** The wrapped key failed authentication: tampered bytes or the wrong owner context. */
  unwrapFailed: 'UNWRAP_FAILED',
  /** The configured escrow key is not a usable RSA key. */
  escrowKeyInvalid: 'ESCROW_KEY_INVALID',
  invalidDataKey: 'INVALID_DATA_KEY',
  envelopeMalformed: 'ENVELOPE_MALFORMED',
  envelopeUnsupportedVersion: 'ENVELOPE_UNSUPPORTED_VERSION',
  /** The ciphertext failed authentication: tampered envelope, wrong key or wrong table, column or row. */
  envelopeAuthenticationFailed: 'ENVELOPE_AUTHENTICATION_FAILED',
  plaintextTooLarge: 'PLAINTEXT_TOO_LARGE',
  invalidBinding: 'INVALID_BINDING',
  /** The data key named by an envelope does not exist in this tenant. */
  dataKeyNotFound: 'DATA_KEY_NOT_FOUND',
  /** The person's data key was destroyed (crypto-shredding): the data is gone for good. */
  dataKeyDestroyed: 'DATA_KEY_DESTROYED',
  /** An operator marked the key as one nothing can open. Not an erasure: a copy may yet be found. */
  dataKeyLost: 'DATA_KEY_LOST',
  /** A recovery from escrow was asked for, and the store in front of the database already works. */
  recoveryNotNeeded: 'RECOVERY_NOT_NEEDED',
  /** A recovery would move keys into a store the operator did not name. */
  recoveryNotConfirmed: 'RECOVERY_NOT_CONFIRMED',
  /** The canary does not open: it may be the wrong store, so nothing is marked. */
  canaryDoesNotOpen: 'CANARY_DOES_NOT_OPEN',
  /** Asked to mark as lost a key that opens. */
  keyOpens: 'KEY_OPENS',
  /** Asked to remove the lost mark of a key that still does not open. */
  keyStillUnreadable: 'KEY_DOES_NOT_OPEN',
  /** The store lacks the master key version that wrapped the key: it may be an older snapshot. */
  wrappingKeyNotInStore: 'WRAPPING_KEY_NOT_IN_STORE',
  /** A recovery left keys behind; their ids are logged. */
  keysLeftBehind: 'KEYS_LEFT_BEHIND',
  /** The store has not yet been proven to open this installation's data: no new key is wrapped. */
  keyStoreNotProven: 'KEY_STORE_NOT_PROVEN',
  /** A value names the data key of another person: refused, since that person's erasure would not cover it. */
  dataKeySubjectMismatch: 'DATA_KEY_SUBJECT_MISMATCH',
  invalidSubject: 'INVALID_SUBJECT',
  /** The transaction was not opened with `withTenant` or `withScope`: a caller bug. */
  tenantNotBound: 'TENANT_NOT_BOUND',
  /** The transaction names no holding organisation (`app.party_org_id`): a caller bug. */
  holderNotBound: 'HOLDER_NOT_BOUND',
  storageInvariant: 'STORAGE_INVARIANT',
  /** No canary was ever planted for this tenant, so nothing can prove its keys. */
  canaryMissing: 'CANARY_MISSING',
  /** The key store did not answer, or answered with a server error. */
  keyStoreUnreachable: 'KEY_STORE_UNREACHABLE',
  /** The key store did not answer within the time limit. */
  keyStoreTimeout: 'KEY_STORE_TIMEOUT',
  /** The key store is sealed: an operator must unseal it. */
  keyStoreSealed: 'KEY_STORE_SEALED',
  /** The token file is missing, or the store refused the token (expired, or not allowed). */
  keyStoreDenied: 'KEY_STORE_DENIED',
  /** The key store answered with something that is not its API. */
  keyStoreBadResponse: 'KEY_STORE_BAD_RESPONSE',
} as const;

export type CryptoErrorReason = (typeof CRYPTO_ERROR_REASONS)[keyof typeof CRYPTO_ERROR_REASONS];

/** The store was asked and this key did not open. Every other reason says nothing about the key. */
export const KEY_DOES_NOT_OPEN: ReadonlySet<CryptoErrorReason> = new Set([
  CRYPTO_ERROR_REASONS.unwrapFailed,
  CRYPTO_ERROR_REASONS.unknownWrappingKey,
]);

const HTTP_INTERNAL = 500;
const HTTP_UNAVAILABLE = 503;

/**
 * Every crypto failure is a server-side fault or a gone-for-good record, never a client mistake,
 * so none maps to a 4xx. A 5xx response carries a generic `detail` (RULINGS §7), and the reason goes to the log.
 * Callers that want a business answer (for example "this person was erased") catch the reason
 * and answer in their own module.
 */
/** Conditions that pass when the key store or its setup is put right: the client may try again. */
const UNAVAILABLE: ReadonlySet<CryptoErrorReason> = new Set([
  CRYPTO_ERROR_REASONS.providerNotConfigured,
  CRYPTO_ERROR_REASONS.keyStoreUnreachable,
  CRYPTO_ERROR_REASONS.keyStoreTimeout,
  CRYPTO_ERROR_REASONS.keyStoreSealed,
  CRYPTO_ERROR_REASONS.keyStoreDenied,
  CRYPTO_ERROR_REASONS.keyStoreBadResponse,
  CRYPTO_ERROR_REASONS.keyStoreNotProven,
]);

const REASON_PROBLEMS: Readonly<
  Record<CryptoErrorReason, { readonly code: ProblemCode; readonly status: number }>
> = Object.fromEntries(
  Object.values(CRYPTO_ERROR_REASONS).map((reason) => [
    reason,
    UNAVAILABLE.has(reason)
      ? { code: PROBLEM_CODES.serviceUnavailable, status: HTTP_UNAVAILABLE }
      : { code: PROBLEM_CODES.internalError, status: HTTP_INTERNAL },
  ]),
) as Record<CryptoErrorReason, { code: ProblemCode; status: number }>;

export class CryptoError extends DomainError {
  constructor(
    readonly reason: CryptoErrorReason,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status } = REASON_PROBLEMS[reason];
    super(code, status, message, options);
  }
}
