/**
 * Seals a conversation's messages (ADR-0020 D2, D9). Pure: the caller brings the key. Every text a
 * message has had, and its removal, is one entry of the conversation's chain, so a changed, added
 * or dropped row no longer verifies.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJson } from '../../platform/audit/canonical-json.js';

export interface ChainEntry {
  readonly chainNo: number;
  readonly messageId: string;
  /** 0 is the message as first written; later numbers are edits or the removal. */
  readonly revNo: number;
  readonly senderUserId: string;
  readonly createdAt: Date;
  readonly bodyMac: string;
}

export interface MessageState {
  readonly messageId: string;
  readonly currentRev: number;
  readonly deletedAt: Date | null;
}

const mac = (key: Uint8Array, domain: string, value: unknown): string =>
  createHmac('sha256', key)
    .update(`${domain}\n${canonicalJson(value)}`)
    .digest('hex');

/** `body` is `null` for the entry that records a removal. */
export const bodyMac = (
  key: Uint8Array,
  messageId: string,
  revNo: number,
  body: string | null,
): string => mac(key, 'chat.body', [messageId, revNo, body]);

export const chainMac = (key: Uint8Array, previous: string | null, entry: ChainEntry): string =>
  mac(key, 'chat.chain', [
    previous,
    entry.chainNo,
    entry.messageId,
    entry.revNo,
    entry.senderUserId,
    entry.createdAt.toISOString(),
    entry.bodyMac,
  ]);

export const stateMac = (key: Uint8Array, state: MessageState): string =>
  mac(key, 'chat.state', [
    state.messageId,
    state.currentRev,
    state.deletedAt?.toISOString() ?? null,
  ]);

const same = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface StoredEntry extends ChainEntry {
  readonly body: string | null;
  readonly chainMac: string;
}

export type ChainFault =
  | { readonly kind: 'gap'; readonly chainNo: number }
  | { readonly kind: 'body' | 'chain'; readonly chainNo: number }
  | { readonly kind: 'head' };

/**
 * The first thing wrong with a conversation's chain, or `null`. `entries` are all of them in order
 * of `chainNo`; `head` is the seal the conversation holds, which catches a dropped last entry.
 */
export function verifyChain(
  key: Uint8Array,
  entries: readonly StoredEntry[],
  head: string | null,
): ChainFault | null {
  let previous: string | null = null;
  for (const [index, entry] of entries.entries()) {
    const { chainNo } = entry;
    if (chainNo !== index + 1) return { kind: 'gap', chainNo: index + 1 };
    if (!same(entry.bodyMac, bodyMac(key, entry.messageId, entry.revNo, entry.body))) {
      return { kind: 'body', chainNo };
    }
    if (!same(entry.chainMac, chainMac(key, previous, entry))) return { kind: 'chain', chainNo };
    previous = entry.chainMac;
  }
  return previous === head ? null : { kind: 'head' };
}
