/**
 * The key-management port (ADR-0012 "Key management", ADR-0013 D3, signatures design S2).
 * Provider-neutral: a cloud KMS (AWS KMS is the reference target), a client's HSM or a key
 * vault each implement it. This slice ships the interface and a development adapter only; no
 * KMS adapter exists yet, and the production profile refuses the development one.
 *
 * What the port guarantees to its callers:
 * - **Signing keys never leave the provider.** `sign` returns a signature, `publicKey` returns
 *   the verifying half. There is no method that returns a private key.
 * - **Data keys are wrapped, never stored in the clear.** `wrapDataKey` takes a fresh data key
 *   and returns an opaque wrapped form that only `unwrapDataKey` of the same provider reads.
 * - **Key ids are loggable, key material is not.** Every `keyId` here is a name or a
 *   fingerprint. Plain data keys and seeds exist only in the memory of the caller that holds them.
 *
 * Algorithm: Ed25519 (RFC 8032), raw 64-byte signatures. UNVERIFIED against the signatures
 * design, which names ES256 (P-256) for seal keys because KMS support for Ed25519 is uneven;
 * it allows the security review to change that before slice S2. This slice follows the P-KEY
 * brief (Ed25519) and keeps the algorithm behind this port so a provider can change it.
 */

/** A signing key's name. Lower-case, 1 to 128 characters: `seal.<tenant>.<epoch>`. See {@link isKeyRef}. */
export type KeyRef = string;

export const KEY_REF_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/;

export function isKeyRef(value: string): value is KeyRef {
  return KEY_REF_PATTERN.test(value);
}

/** A data key in its wrapped form, with the id of the key that wrapped it. Safe to store and to log the id. */
export interface WrappedDataKey {
  /** Identifies the wrapping key (a fingerprint or a KMS key id), so a rotated root still unwraps old keys. */
  readonly wrappingKeyId: string;
  readonly bytes: Uint8Array;
}

export interface KeyPort {
  /** Names the provider in logs and errors (`development`, later `aws-kms`). */
  readonly providerId: string;

  /** Ed25519 signature (64 bytes, raw) of `message` under `keyRef`. The key is created on first use where the provider allows it. */
  sign(keyRef: KeyRef, message: Uint8Array): Promise<Uint8Array>;

  /** The raw 32-byte Ed25519 public key of `keyRef`. */
  publicKey(keyRef: KeyRef): Promise<Uint8Array>;

  /**
   * Wraps a 32-byte data key. `context` is bound as authenticated data, so a wrapped key
   * unwraps only for the same context (the owner of the key). Pass a stable, non-secret string.
   */
  wrapDataKey(dataKey: Uint8Array, context: string): Promise<WrappedDataKey>;

  /** Reverses `wrapDataKey`. Rejects with a {@link CryptoError} when the context, the key id or the bytes do not match. */
  unwrapDataKey(wrapped: WrappedDataKey, context: string): Promise<Uint8Array>;

  /**
   * Master-key rotation (ADR-0012 `rotate`, ADR-0019 D5.3 "new key version, re-wrap lazily"):
   * returns the same data key wrapped under the provider's **current** wrapping key. A key that is
   * already wrapped under it comes back unchanged. The plain key never leaves the provider where
   * the provider can re-wrap internally (a KMS `ReEncrypt`). Fails like `unwrapDataKey`, and fails
   * with `UNKNOWN_WRAPPING_KEY` once the retired key it needs has been dropped.
   */
  rewrapDataKey(wrapped: WrappedDataKey, context: string): Promise<WrappedDataKey>;
}
