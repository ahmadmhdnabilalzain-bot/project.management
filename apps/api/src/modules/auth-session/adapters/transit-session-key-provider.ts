import type { TransitClient } from '../../../platform/crypto/key-store/transit-client.js';
import {
  type SessionKeyProvider,
  SessionKeyUnavailableError,
} from '../ports/session-key-provider.port.js';

/** The managed {@link SessionKeyProvider}: the key-encryption key stays in the key store. */
export class TransitSessionKeyProvider implements SessionKeyProvider {
  readonly name = 'transit';

  constructor(private readonly client: TransitClient) {}

  async wrap(dataKey: Buffer, context: string): Promise<Buffer> {
    try {
      return Buffer.from(await this.client.encrypt(dataKey, context), 'utf8');
    } catch (error) {
      throw new SessionKeyUnavailableError({ cause: error });
    }
  }

  async unwrap(wrapped: Buffer, context: string): Promise<Buffer> {
    try {
      return await this.client.decrypt(wrapped.toString('utf8'), context);
    } catch (error) {
      throw new SessionKeyUnavailableError({ cause: error });
    }
  }
}
