/**
 * Key-management port for event envelopes (ADR-0013 D3). Provider-neutral: a cloud
 * KMS, a client's HSM or a key vault each implement it (ADR-0012). The signing
 * side runs only in the relay; workers hold the verifying side only, so a
 * compromised worker cannot forge an envelope for another consumer or tenant.
 *
 * Rotation: one active key id signs. Verifiers accept the active id and every
 * earlier id that has not retired. An id retires no sooner than 30 days after its
 * last signature, because `dlq replay` re-verifies old failed envelopes.
 *
 * No production adapter exists yet (it arrives with ADR-0012). The only adapter in
 * this slice is the in-memory one under `testing/`, which tests use.
 */
export interface EventSigningKeys {
  /** The key id that signs new envelopes. Rejects when no signing key is available. */
  activeKeyId(): Promise<string>;
  /** Ed25519 signature of `message` under key `keyId`. Where a KMS can sign, the key never leaves it. */
  sign(keyId: string, message: Uint8Array): Promise<Uint8Array>;
}

export interface EventVerifyKeys {
  /** True only when `signature` is valid for `message` under `keyId`. Unknown or retired ids are false. */
  verify(keyId: string, message: Uint8Array, signature: Uint8Array): Promise<boolean>;
}
