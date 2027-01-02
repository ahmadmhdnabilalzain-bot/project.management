/** The statements on certificates and their lines. Row security gives a company its own only. */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { boqBill, boqItem, boqItemPrice, boqRevision } from '../boq/persistence/schema.js';
import { paymentCertificate, paymentCertificateLine } from './persistence/schema.js';
import type { CertificateRow, LineRow } from './certificates.views.js';

const INSERT_CHUNK = 500;

export async function findCertificate(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock = false } = {},
): Promise<CertificateRow | undefined> {
  const query = tx
    .select()
    .from(paymentCertificate)
    .where(and(eq(paymentCertificate.projectId, projectId), eq(paymentCertificate.id, id)));
  const [row] = lock ? await query.for('update') : await query;
  return row;
}

export function listCertificates(
  tx: TenantTransaction,
  projectId: string,
  limit: number,
): Promise<CertificateRow[]> {
  return tx
    .select()
    .from(paymentCertificate)
    .where(eq(paymentCertificate.projectId, projectId))
    .orderBy(desc(paymentCertificate.createdAt), asc(paymentCertificate.id))
    .limit(limit);
}

/** The last certificate of a contract, draft or issued: at most one is a draft. */
export async function lastCertificate(
  tx: TenantTransaction,
  contractId: string,
): Promise<CertificateRow | undefined> {
  const [row] = await tx
    .select()
    .from(paymentCertificate)
    .where(eq(paymentCertificate.contractId, contractId))
    .orderBy(desc(paymentCertificate.certificateNo))
    .limit(1);
  return row;
}

export function linesOf(tx: TenantTransaction, certificateId: string): Promise<LineRow[]> {
  return tx
    .select()
    .from(paymentCertificateLine)
    .where(eq(paymentCertificateLine.certificateId, certificateId))
    .orderBy(asc(paymentCertificateLine.sortNo));
}

export async function insertLines(
  tx: TenantTransaction,
  lines: readonly (typeof paymentCertificateLine.$inferInsert)[],
): Promise<void> {
  for (let start = 0; start < lines.length; start += INSERT_CHUNK) {
    await tx.insert(paymentCertificateLine).values(lines.slice(start, start + INSERT_CHUNK));
  }
}

export async function findOwnBill(tx: TenantTransaction, billId: string, ownerOrgId: string) {
  const [bill] = await tx
    .select()
    .from(boqBill)
    .where(and(eq(boqBill.id, billId), eq(boqBill.ownerOrgId, ownerOrgId)));
  return bill;
}

/** The items of the bill's last revision, each with its own company's price where it has one. */
export async function pricedItems(tx: TenantTransaction, billId: string) {
  const [revision] = await tx
    .select({ id: boqRevision.id })
    .from(boqRevision)
    .where(eq(boqRevision.billId, billId))
    .orderBy(desc(boqRevision.revisionNo))
    .limit(1);
  if (revision === undefined) throw new Error(`Bill ${billId} has no revision.`);
  return tx
    .select({
      item: boqItem,
      priceMinor: sql<
        string | null
      >`coalesce(${boqItemPrice.rateMinor}, ${boqItemPrice.lumpSumMinor})`,
    })
    .from(boqItem)
    .leftJoin(boqItemPrice, eq(boqItemPrice.itemId, boqItem.id))
    .where(eq(boqItem.revisionId, revision.id))
    .orderBy(asc(boqItem.sortNo));
}
