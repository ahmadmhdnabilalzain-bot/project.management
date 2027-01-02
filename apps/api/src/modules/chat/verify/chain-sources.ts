/**
 * Where the chains lie and how they are read for verification. Conversations and the two classes of
 * record thread keep their entries in tables of one shape, so one reader serves them all.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { StoredEntry } from '../chat.seals.js';

export interface ChainSource {
  readonly kind: 'conversation' | 'thread_shared' | 'thread_internal';
  readonly chains: string;
  readonly messages: string;
  readonly revisions: string;
  /** The column of a message and of a revision that names its chain. */
  readonly parent: string;
  /** Only a conversation's messages can be edited and removed, and carry a seal of that state. */
  readonly editable: boolean;
}

const threadSource = (kind: 'thread_shared' | 'thread_internal', of: 'wsh' | 'prv') => ({
  kind,
  chains: `chat_thread_${of}`,
  messages: `chat_thread_message_${of}`,
  revisions: `chat_thread_message_revision_${of}`,
  parent: 'thread_id',
  editable: false,
});

export const CHAIN_SOURCES: readonly ChainSource[] = [
  {
    kind: 'conversation',
    chains: 'chat_conversation',
    messages: 'chat_message',
    revisions: 'chat_message_revision',
    parent: 'conversation_id',
    editable: true,
  },
  threadSource('thread_shared', 'wsh'),
  threadSource('thread_internal', 'prv'),
];

export interface ChainHead {
  readonly nextChainNo: number;
  readonly nextSeq: number;
  readonly chainHead: string | null;
}

/** One revision as stored, with what its message row says beside it. */
export interface SealedRow extends StoredEntry {
  readonly seq: number;
  readonly macKeyId: string;
  /** The message row names another chain than this entry of it does. */
  readonly astray: boolean;
  /** The message row's own copy of its first seal. */
  readonly message: {
    readonly chainNo: number;
    readonly chainMac: string;
    readonly bodyMac: string;
    readonly createdAt: Date;
  };
  /** `null` for a thread, whose messages have no state to seal. */
  readonly state: {
    readonly currentRev: number;
    readonly deletedAt: Date | null;
    readonly stateMac: string;
  } | null;
}

/**
 * Every chain of the kind, the longest unverified first. What `chat_chain_check` says only orders
 * the list and never leaves a chain out: somebody who can write to the database can write any time
 * there. A time later than the run itself counts as never.
 */
export async function chainsToVerify(
  tx: TenantTransaction,
  source: ChainSource,
  startedAt: Date,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    select chain.id
      from ${sql.identifier(source.chains)} chain
      left join chat_chain_check last
        on last.tenant_id = chain.tenant_id and last.chain_id = chain.id
     order by case when last.checked_at <= ${startedAt.toISOString()}::timestamptz
                   then last.checked_at end asc nulls first,
              chain.id`);
  return rows.map((row) => row.id);
}

export async function chainHead(
  tx: TenantTransaction,
  source: ChainSource,
  chainId: string,
): Promise<ChainHead> {
  const { rows } = await tx.execute<{
    next_chain_no: string;
    next_seq: string;
    chain_head: string | null;
  }>(sql`
    select next_chain_no, next_seq, chain_head
      from ${sql.identifier(source.chains)} where id = ${chainId}`);
  const [row] = rows;
  if (row === undefined) throw new Error('the chain to verify does not exist');
  return {
    nextChainNo: Number(row.next_chain_no),
    nextSeq: Number(row.next_seq),
    chainHead: row.chain_head,
  };
}

interface StoredRow extends Record<string, unknown> {
  chain_no: string;
  message_id: string;
  rev_no: number;
  body: string | null;
  body_mac: string;
  chain_mac: string;
  created_at: string | Date;
  sender_user_id: string;
  seq: string;
  mac_key_id: string;
  astray: boolean;
  message_chain_no: string;
  message_chain_mac: string;
  message_body_mac: string;
  message_created_at: string | Date;
  current_rev: number | null;
  deleted_at: string | Date | null;
  state_mac: string | null;
}

const toSealedRow = (row: StoredRow): SealedRow => ({
  chainNo: Number(row.chain_no),
  messageId: row.message_id,
  revNo: row.rev_no,
  body: row.body,
  bodyMac: row.body_mac,
  chainMac: row.chain_mac,
  createdAt: new Date(row.created_at),
  senderUserId: row.sender_user_id,
  seq: Number(row.seq),
  macKeyId: row.mac_key_id,
  astray: row.astray,
  message: {
    chainNo: Number(row.message_chain_no),
    chainMac: row.message_chain_mac,
    bodyMac: row.message_body_mac,
    createdAt: new Date(row.message_created_at),
  },
  state:
    row.state_mac === null || row.current_rev === null
      ? null
      : {
          currentRev: row.current_rev,
          deletedAt: row.deleted_at === null ? null : new Date(row.deleted_at),
          stateMac: row.state_mac,
        },
});

/** Entries `from` up to but not including `below`, in order, at most `limit` of them. */
export async function chainEntries(
  tx: TenantTransaction,
  source: ChainSource,
  chainId: string,
  range: { readonly from: number; readonly below: number; readonly limit: number },
): Promise<SealedRow[]> {
  const state = source.editable
    ? sql`message.current_rev, message.deleted_at, message.state_mac`
    : sql`null::integer as current_rev, null::timestamptz as deleted_at, null::text as state_mac`;
  const parent = sql.identifier(source.parent);
  const { rows } = await tx.execute<StoredRow>(sql`
    select revision.chain_no, revision.message_id, revision.rev_no, revision.body,
           revision.body_mac, revision.chain_mac, revision.created_at,
           message.sender_user_id, message.seq, message.mac_key_id,
           message.chain_no as message_chain_no, message.chain_mac as message_chain_mac,
           message.body_mac as message_body_mac, message.created_at as message_created_at,
           message.${parent} is distinct from revision.${parent} as astray,
           ${state}
      from ${sql.identifier(source.revisions)} revision
      join ${sql.identifier(source.messages)} message
        on message.tenant_id = revision.tenant_id and message.id = revision.message_id
     where revision.${parent} = ${chainId}
       and revision.chain_no >= ${range.from} and revision.chain_no < ${range.below}
     order by revision.chain_no
     limit ${range.limit}`);
  return rows.map(toSealedRow);
}

/**
 * A row that stands beside the chain, which walking it cannot reach: a message with no first text,
 * or an entry numbered past the chain's own counter. One statement, so a send that commits while
 * the chain is read is never taken for one.
 */
export async function strayMessage(
  tx: TenantTransaction,
  source: ChainSource,
  chainId: string,
): Promise<string | null> {
  const parent = sql.identifier(source.parent);
  const { rows } = await tx.execute<{ id: string }>(sql`
    select message.id
      from ${sql.identifier(source.messages)} message
     where message.${parent} = ${chainId}
       and not exists (
         select 1 from ${sql.identifier(source.revisions)} revision
          where revision.tenant_id = message.tenant_id
            and revision.${parent} = message.${parent}
            and revision.message_id = message.id and revision.rev_no = 0)
    union all
    select revision.message_id
      from ${sql.identifier(source.revisions)} revision
      join ${sql.identifier(source.chains)} chain
        on chain.tenant_id = revision.tenant_id and chain.id = revision.${parent}
     where revision.${parent} = ${chainId} and revision.chain_no >= chain.next_chain_no
     limit 1`);
  return rows[0]?.id ?? null;
}

/**
 * A message whose row does not say what its newest entry says: which text is current, whether and
 * by whom it was removed, and when it was last edited. The seal on the row cannot tell, because an
 * older seal is as good as the newest; with the current revision right, the seal does cover the
 * time of removal. One statement, so a change that commits meanwhile is seen
 * whole or not at all. The database takes no text after a removal, so the newest entry is one.
 */
export async function outdatedState(
  tx: TenantTransaction,
  source: ChainSource,
  chainId: string,
): Promise<string | null> {
  if (!source.editable) return null;
  const parent = sql.identifier(source.parent);
  const { rows } = await tx.execute<{ id: string }>(sql`
    select message.id
      from ${sql.identifier(source.messages)} message
      join lateral (
        select max(revision.rev_no) as rev_no,
               max(revision.created_at) filter (where revision.body is null) as removed_at,
               max(revision.created_at)
                 filter (where revision.rev_no > 0 and revision.body is not null) as edited_at
          from ${sql.identifier(source.revisions)} revision
         where revision.tenant_id = message.tenant_id and revision.message_id = message.id
      ) sealed on true
     where message.${parent} = ${chainId}
       and (message.current_rev is distinct from sealed.rev_no
         or message.edited_at is distinct from sealed.edited_at
         or message.deleted_by is distinct from
            case when sealed.removed_at is not null then message.sender_user_id end)
     limit 1`);
  return rows[0]?.id ?? null;
}
