import { createHmac } from 'node:crypto';
import type { ContactSealingConfig } from '../../../config/mail-config.js';
import { AesGcmSecretSealer, SecretSealingError } from '../../../platform/crypto/secret-sealer.js';

export interface SealedAddress {
  readonly sealed: Buffer;
  readonly keyId: string;
}

/** Where an address belongs: moved to another contact or installation, it does not open. */
export interface AddressPlace {
  readonly tenantId: string;
  readonly contactId: string;
}

/**
 * The address of a contact at rest. Keys of its own from the configuration, not the person data
 * keys: the worker that sends has none of those. The first key writes and every key reads, so
 * that a key can be rotated without losing what it sealed.
 */
export class ContactAddresses {
  private readonly sealer: AesGcmSecretSealer;
  private readonly activeKeyId: string;
  /** One per key, derived, so that hashing and sealing never share a key. */
  private readonly hashKeys: ReadonlyMap<string, Buffer>;

  constructor(config: ContactSealingConfig) {
    const all = [config, ...config.earlier].map(
      ({ id, material }) => [id, Buffer.from(material, 'base64')] as const,
    );
    this.activeKeyId = config.id;
    this.sealer = new AesGcmSecretSealer(new Map(all), config.id);
    this.hashKeys = new Map(
      all.map(([id, material]) => [
        id,
        createHmac('sha256', material).update('contact-address-hash').digest(),
      ]),
    );
  }

  /** The same address, however it was typed, under one key; `null` for a key not held. */
  hash(address: string, keyId: string = this.activeKeyId): string | null {
    const key = this.hashKeys.get(keyId);
    return key === undefined
      ? null
      : createHmac('sha256', key).update(address.trim().toLowerCase()).digest('hex');
  }

  /** Under every key: an address added before a rotation is still the same address. */
  hashes(address: string): string[] {
    return [...this.hashKeys.keys()].flatMap((keyId) => this.hash(address, keyId) ?? []);
  }

  seal(address: string, place: AddressPlace): SealedAddress {
    const { keyId, bytes } = this.sealer.seal(Buffer.from(address.trim(), 'utf8'), aad(place));
    return { sealed: bytes, keyId };
  }

  /** `null` when no key held opens it: the contact is then replaced by a new one. */
  open(address: { sealed: Uint8Array; keyId: string }, place: AddressPlace): string | null {
    try {
      return this.sealer
        .open({ keyId: address.keyId, bytes: Buffer.from(address.sealed) }, aad(place))
        .toString('utf8');
    } catch (error) {
      if (error instanceof SecretSealingError) return null;
      throw error;
    }
  }
}

const aad = ({ tenantId, contactId }: AddressPlace): string =>
  `subcontractor_contact:${tenantId}:${contactId}`;
