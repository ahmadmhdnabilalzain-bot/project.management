import { randomBytes } from 'node:crypto';
import {
  AES_KEY_BYTES,
  aesGcmOpen,
  aesGcmSeal,
  GCM_NONCE_BYTES,
  GCM_TAG_BYTES,
} from '../../../platform/crypto/aes-gcm.js';
import type { KeyPort } from '../../../platform/crypto/key-port.js';
import type { ENVELOPE_KINDS } from '../../../platform/database/schema/index.js';

/** Where an envelope belongs. All of it is authenticated, so a row moved elsewhere does not open. */
export interface EnvelopePlace {
  readonly tenderId: string;
  readonly bidId: string;
  readonly kind: (typeof ENVELOPE_KINDS)[number];
  readonly versionNo: number;
  readonly issueNo: number;
}

export interface SealedEnvelope {
  /** Nonce, ciphertext, tag. */
  readonly ciphertext: Buffer;
  readonly wrappedDek: Buffer;
  readonly wrappingKeyId: string;
}

const boundTo = (place: EnvelopePlace): Buffer =>
  Buffer.from(
    [place.tenderId, place.bidId, place.kind, place.versionNo, place.issueNo].join('|'),
    'utf8',
  );

/** The name of the tender's key: a data key wrapped for one tender unwraps for no other. */
const tenderKey = (tenderId: string) => `tender:${tenderId}`;

/**
 * The seal of a bid envelope (design `tender.md` 4.6): a fresh data key for each envelope, wrapped
 * under the tender's key at the key-management port. The database only ever holds what this returns.
 */
export class BidSeal {
  constructor(private readonly keys: KeyPort) {}

  async seal(place: EnvelopePlace, content: unknown): Promise<SealedEnvelope> {
    const dataKey = randomBytes(AES_KEY_BYTES);
    try {
      const nonce = randomBytes(GCM_NONCE_BYTES);
      const sealed = aesGcmSeal(
        dataKey,
        nonce,
        Buffer.from(JSON.stringify(content), 'utf8'),
        boundTo(place),
      );
      const wrapped = await this.keys.wrapDataKey(dataKey, tenderKey(place.tenderId));
      return {
        ciphertext: Buffer.concat([nonce, sealed.ciphertext, sealed.tag]),
        wrappedDek: Buffer.from(wrapped.bytes),
        wrappingKeyId: wrapped.wrappingKeyId,
      };
    } finally {
      dataKey.fill(0);
    }
  }

  /** The content, or an error when the envelope is not the one sealed for this place. */
  async open(place: EnvelopePlace, sealed: SealedEnvelope): Promise<unknown> {
    const dataKey = await this.keys.unwrapDataKey(
      { wrappingKeyId: sealed.wrappingKeyId, bytes: sealed.wrappedDek },
      tenderKey(place.tenderId),
    );
    try {
      const { ciphertext } = sealed;
      const end = ciphertext.length - GCM_TAG_BYTES;
      const plain = aesGcmOpen(
        dataKey,
        ciphertext.subarray(0, GCM_NONCE_BYTES),
        {
          ciphertext: ciphertext.subarray(GCM_NONCE_BYTES, end),
          tag: ciphertext.subarray(end),
        },
        boundTo(place),
      );
      return JSON.parse(Buffer.from(plain).toString('utf8'));
    } finally {
      dataKey.fill(0);
    }
  }
}
