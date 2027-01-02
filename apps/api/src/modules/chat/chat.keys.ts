import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { chatMacKeys } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface ChatMacKey {
  readonly id: string;
  readonly key: Uint8Array;
}

const DATA_KEY_BYTES = 32;

const contextOf = (tenantId: string): string => `chat-mac:${tenantId}`;

/**
 * The tenant's key for message seals: made on first use, stored only wrapped by the key port. The
 * plain key is kept in memory after it is first unwrapped.
 */
export class ChatKeys {
  private readonly unwrapped = new Map<string, Uint8Array>();

  constructor(private readonly keyPort: KeyPort) {}

  /** The tenant's key if it has one. Never makes one: a verification must not. */
  async existing(tx: TenantTransaction, tenantId: string): Promise<ChatMacKey | undefined> {
    const stored = await this.find(tx, tenantId);
    if (stored === undefined) return undefined;
    const known = this.unwrapped.get(stored.id);
    const key =
      known ??
      (await this.keyPort.unwrapDataKey(
        { wrappingKeyId: stored.wrappingKeyId, bytes: stored.wrappedKey },
        contextOf(tenantId),
      ));
    this.unwrapped.set(stored.id, key);
    return { id: stored.id, key };
  }

  async current(tx: TenantTransaction, tenantId: string): Promise<ChatMacKey> {
    const context = contextOf(tenantId);
    const found = await this.existing(tx, tenantId);
    if (found !== undefined) return found;
    const wrapped = await this.keyPort.wrapDataKey(randomBytes(DATA_KEY_BYTES), context);
    // Two first messages at once: one row wins, and both go on with it.
    await tx
      .insert(chatMacKeys)
      .values({
        tenantId,
        id: randomUUID(),
        wrappingKeyId: wrapped.wrappingKeyId,
        wrappedKey: Buffer.from(wrapped.bytes),
      })
      .onConflictDoNothing();
    return this.current(tx, tenantId);
  }

  private async find(tx: TenantTransaction, tenantId: string) {
    const [row] = await tx.select().from(chatMacKeys).where(eq(chatMacKeys.tenantId, tenantId));
    return row;
  }
}
