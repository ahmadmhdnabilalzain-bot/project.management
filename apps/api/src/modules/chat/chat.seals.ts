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

/** Walks a chain from its first entry, fed in order of `chainNo`, in as many pieces as wanted. */
export class ChainWalk {
  private previous: string | null = null;
  private expected = 1;

  constructor(private readonly key: Uint8Array) {}

  /** The number the next entry has to carry. */
  get nextChainNo(): number {
    return this.expected;
  }

  /** What is wrong with the next entry, or `null`. A fault ends the walk. */
  next(entry: StoredEntry): ChainFault | null {
    const { chainNo } = entry;
    if (chainNo !== this.expected) return { kind: 'gap', chainNo: this.expected };
    if (!same(entry.bodyMac, bodyMac(this.key, entry.messageId, entry.revNo, entry.body))) {
      return { kind: 'body', chainNo };
    }
    if (!same(entry.chainMac, chainMac(this.key, this.previous, entry))) {
      return { kind: 'chain', chainNo };
    }
    this.previous = entry.chainMac;
    this.expected += 1;
    return null;
  }

  /** `head` is the seal the conversation holds, which catches a dropped last entry. */
  end(head: string | null): ChainFault | null {
    return this.previous === head ? null : { kind: 'head' };
  }
}

/** The first thing wrong with a whole chain, or `null`. */
export function verifyChain(
  key: Uint8Array,
  entries: readonly StoredEntry[],
  head: string | null,
): ChainFault | null {
  const walk = new ChainWalk(key);
  for (const entry of entries) {
    const fault = walk.next(entry);
    if (fault !== null) return fault;
  }
  return walk.end(head);
}
