/** The statements of a submit and of a new revision. Row security decides what each reaches. */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contract, contractParty } from '../../contracts/persistence/schema.js';
import { redactedPriceError } from '../boq.errors.js';
import type { StoredBill, StoredRevision } from '../boq.repository.js';
import { boqReviewComment, boqReviewPriceComment } from '../persistence/review-schema.js';
import { BOQ_RECORD_TYPE, boqItem, boqItemPrice, boqRevision } from '../persistence/schema.js';

export interface BoqParties {
  readonly employers: readonly string[];
  readonly engineers: readonly string[];
}

/** The companies of the bill's main contract who see what is sent; `undefined` without one. */
export async function reviewParties(
  tx: TenantTransaction,
  contractId: string,
): Promise<BoqParties | undefined> {
  const rows = await tx
    .select({ role: contractParty.role, organisationId: participants.organisationId })
    .from(contractParty)
    .innerJoin(contract, eq(contract.id, contractParty.contractId))
    .innerJoin(participants, eq(participants.id, contractParty.participantId))
    .where(and(eq(contract.id, contractId), eq(contract.kind, 'main')))
    .orderBy(asc(participants.createdAt), asc(participants.id));
  if (rows.length === 0) return undefined;
  const of = (role: string) =>
    rows.flatMap((row) => (row.role === role ? [row.organisationId] : []));
  return { employers: of('employer'), engineers: of('engineer') };
}

/** The companies that hold a grant on the bill already. A reviewer keeps the grant of its step. */
export async function holdersOf(tx: TenantTransaction, billId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(eq(recordPartyGrant.recordType, BOQ_RECORD_TYPE), eq(recordPartyGrant.recordId, billId)),
    );
  return new Set(rows.map((row) => row.orgId));
}

export async function hasOpenComments(tx: TenantTransaction, billId: string): Promise<boolean> {
  for (const table of [boqReviewComment, boqReviewPriceComment]) {
    const open = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.billId, billId), eq(table.status, 'open')))
      .limit(1);
    if (open.length > 0) return true;
  }
  return false;
}

/** Copies the working price of every priced item of the draft into the frozen table. */
export async function freezePrices(
  tx: TenantTransaction,
  bill: StoredBill,
  revision: StoredRevision,
): Promise<void> {
  try {
    await tx.execute(sql`
      insert into boq_agreed_price
        (item_id, tenant_id, project_id, contract_id, bill_id, revision_id, currency,
         rate_minor, lump_sum_minor)
      select p.item_id, p.tenant_id, p.project_id, ${bill.contractId}::uuid, p.bill_id,
             i.revision_id, p.currency, p.rate_minor, p.lump_sum_minor
        from boq_item_price p
        join boq_item i on i.tenant_id = p.tenant_id and i.id = p.item_id
       where i.revision_id = ${revision.id}`);
  } catch (error) {
    throw redactedPriceError(error);
  }
}

export async function markSubmitted(
  tx: TenantTransaction,
  revisionId: string,
  workflowInstanceId: string,
): Promise<void> {
  await tx
    .update(boqRevision)
    .set({ status: 'submitted', workflowInstanceId })
    .where(eq(boqRevision.id, revisionId));
}

/** The working prices follow their items into the new revision. */
export async function copyPrices(
  tx: TenantTransaction,
  newIdOf: ReadonlyMap<string, string>,
): Promise<void> {
  const rows = await tx
    .select()
    .from(boqItemPrice)
    .where(inArray(boqItemPrice.itemId, [...newIdOf.keys()]));
  const copies = rows.map((row) => ({ ...row, itemId: newIdOf.get(row.itemId) ?? row.itemId }));
  try {
    for (let at = 0; at < copies.length; at += 500) {
      await tx.insert(boqItemPrice).values(copies.slice(at, at + 500));
    }
  } catch (error) {
    throw redactedPriceError(error);
  }
}

export function itemsInOrder(tx: TenantTransaction, revisionId: string) {
  return tx
    .select()
    .from(boqItem)
    .where(eq(boqItem.revisionId, revisionId))
    .orderBy(asc(boqItem.sortNo));
}
