import { createHmac } from 'node:crypto';
import type { ContactSealingConfig } from '../../../config/mail-config.js';
import { AesGcmSecretSealer } from '../../../platform/crypto/secret-sealer.js';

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
 * The address of a contact at rest. A key of its own from the configuration, not the person data
 * keys: the worker that sends has none of those, and retiring a contact deletes the address.
 */
export class ContactAddresses {
  private readonly sealer: AesGcmSecretSealer;
  private readonly keyId: string;
  private readonly hashKey: Buffer;

  constructor(config: ContactSealingConfig) {
    const material = Buffer.from(config.material, 'base64');
    this.keyId = config.id;
    this.sealer = new AesGcmSecretSealer(new Map([[config.id, material]]), config.id);
    // A second key, so that the hash and the sealing never share one.
    this.hashKey = createHmac('sha256', material).update('contact-address-hash').digest();
  }

  /** The same address, however it was typed. */
  hash(address: string): string {
    return createHmac('sha256', this.hashKey).update(address.trim().toLowerCase()).digest('hex');
  }

  seal(address: string, place: AddressPlace): SealedAddress {
    const { keyId, bytes } = this.sealer.seal(Buffer.from(address.trim(), 'utf8'), aad(place));
    return { sealed: bytes, keyId };
  }

  open(address: { sealed: Uint8Array; keyId: string }, place: AddressPlace): string {
    return this.sealer
      .open({ keyId: address.keyId, bytes: Buffer.from(address.sealed) }, aad(place))
      .toString('utf8');
  }

  get activeKeyId(): string {
    return this.keyId;
  }
}

const aad = ({ tenantId, contactId }: AddressPlace): string =>
  `subcontractor_contact:${tenantId}:${contactId}`;
