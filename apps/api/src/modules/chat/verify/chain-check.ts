/**
 * Verifies one chain in pieces (ADR-0020 D2): the walk of its seals, and what the seals do not
 * cover by themselves (the order messages are shown in, their state, their own rows). Each piece is
 * read in its own short transaction. The head is read first and the walk stops there, so a message
 * sent meanwhile is left to the next run.
 */
import type { Database } from '../../../platform/database/database.js';
import type { CHAT_CHAIN_FAULTS } from '../../../platform/telemetry/metrics/label-sets.js';
import type { ChatMacKey } from '../chat.keys.js';
import { ChainWalk, stateMac } from '../chat.seals.js';
import {
  chainEntries,
  chainHead,
  type ChainSource,
  outdatedState,
  type SealedRow,
  strayMessage,
} from './chain-sources.js';

export type ChainFaultKind = (typeof CHAT_CHAIN_FAULTS)[number];

export interface FoundFault {
  readonly kind: ChainFaultKind;
  readonly chainNo: number | null;
  readonly messageId: string | null;
}

export interface ChainOutcome {
  readonly entries: number;
  readonly fault: FoundFault | null;
}

export interface ChainCheckDependencies {
  /** The read-only login. */
  readonly auditor: Database;
  readonly tenantId: string;
  /** `undefined` while the tenant has no key, which no sealed entry can then have used. */
  readonly key: ChatMacKey | undefined;
  readonly batch: number;
}

/** What the message row of a first text says beside its chain, if anything is wrong. */
function rowFault(key: ChatMacKey, row: SealedRow, lastSeq: number): ChainFaultKind | null {
  if (row.seq !== lastSeq + 1) return 'order';
  const { message, state } = row;
  const copied =
    message.chainNo === row.chainNo &&
    message.chainMac === row.chainMac &&
    message.bodyMac === row.bodyMac &&
    message.createdAt.getTime() === row.createdAt.getTime();
  if (!copied) return 'message';
  if (state === null) return null;
  const expected = stateMac(key.key, {
    messageId: row.messageId,
    currentRev: state.currentRev,
    deletedAt: state.deletedAt,
  });
  return expected === state.stateMac ? null : 'state';
}

/** Feeds rows into the walk, keeping count of the messages they start. */
class RowCheck {
  private readonly walk: ChainWalk;
  lastSeq = 0;

  constructor(private readonly key: ChatMacKey) {
    this.walk = new ChainWalk(key.key);
  }

  get nextChainNo(): number {
    return this.walk.nextChainNo;
  }

  next(row: SealedRow): FoundFault | null {
    const at = (kind: ChainFaultKind, chainNo = row.chainNo): FoundFault => ({
      kind,
      chainNo,
      messageId: row.messageId,
    });
    if (row.macKeyId !== this.key.id) return at('key');
    const sealed = this.walk.next(row);
    if (sealed !== null) return at(sealed.kind, 'chainNo' in sealed ? sealed.chainNo : row.chainNo);
    if (row.astray) return at('message');
    if (row.revNo !== 0) return null;
    const fault = rowFault(this.key, row, this.lastSeq);
    this.lastSeq = row.seq;
    return fault === null ? null : at(fault);
  }

  end(head: string | null): boolean {
    return this.walk.end(head) === null;
  }
}

const headFault: FoundFault = { kind: 'head', chainNo: null, messageId: null };

export async function checkChain(
  { auditor, tenantId, key, batch }: ChainCheckDependencies,
  source: ChainSource,
  chainId: string,
): Promise<ChainOutcome> {
  const head = await auditor.withTenant(tenantId, (tx) => chainHead(tx, source, chainId));
  if (key === undefined) {
    const unsealed = head.nextChainNo === 1 && head.chainHead === null;
    return { entries: 0, fault: unsealed ? null : { ...headFault, kind: 'key' } };
  }
  const check = new RowCheck(key);
  let entries = 0;
  for (;;) {
    const range = { from: check.nextChainNo, below: head.nextChainNo, limit: batch };
    const rows = await auditor.withTenant(tenantId, (tx) =>
      chainEntries(tx, source, chainId, range),
    );
    for (const row of rows) {
      const fault = check.next(row);
      if (fault !== null) return { entries, fault };
      entries += 1;
    }
    if (rows.length < batch) break;
  }
  const complete =
    check.end(head.chainHead) &&
    check.nextChainNo === head.nextChainNo &&
    check.lastSeq === head.nextSeq - 1;
  const beside = await besideTheChain(auditor, tenantId, source, chainId);
  return { entries, fault: beside ?? (complete ? null : headFault) };
}

/** What the walk cannot reach: rows beside the chain, and message rows behind their newest entry. */
async function besideTheChain(
  auditor: Database,
  tenantId: string,
  source: ChainSource,
  chainId: string,
): Promise<FoundFault | null> {
  const stray = await auditor.withTenant(tenantId, (tx) => strayMessage(tx, source, chainId));
  if (stray !== null) return { kind: 'message', chainNo: null, messageId: stray };
  const outdated = await auditor.withTenant(tenantId, (tx) => outdatedState(tx, source, chainId));
  return outdated === null ? null : { kind: 'state', chainNo: null, messageId: outdated };
}
