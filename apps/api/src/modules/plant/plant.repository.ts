/** The queries of the register. Row security holds every one of them to the caller's project. */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  locationNodes,
  plantAssetMoves,
  plantAssets,
  plantCertificates,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export type StoredAsset = typeof plantAssets.$inferSelect;
export type StoredCertificate = typeof plantCertificates.$inferSelect;
export type StoredMove = typeof plantAssetMoves.$inferSelect;

export function listAssets(tx: TenantTransaction, limit: number): Promise<StoredAsset[]> {
  return tx.select().from(plantAssets).orderBy(asc(plantAssets.ref)).limit(limit);
}

export async function findAsset(
  tx: TenantTransaction,
  id: string,
  { lock = false } = {},
): Promise<StoredAsset | undefined> {
  const query = tx.select().from(plantAssets).where(eq(plantAssets.id, id));
  const [row] = await (lock ? query.for('update') : query);
  return row;
}

export function certificatesOf(
  tx: TenantTransaction,
  assetIds: readonly string[],
): Promise<StoredCertificate[]> {
  if (assetIds.length === 0) return Promise.resolve([]);
  return tx
    .select()
    .from(plantCertificates)
    .where(inArray(plantCertificates.assetId, [...assetIds]))
    .orderBy(desc(plantCertificates.validTo), desc(plantCertificates.ref));
}

/**
 * Certificates that count or wait, of machines still on the register, the soonest to run out first.
 */
export function boardCertificates(
  tx: TenantTransaction,
  limit: number,
): Promise<{ certificate: StoredCertificate; asset: StoredAsset }[]> {
  return tx
    .select({ certificate: plantCertificates, asset: plantAssets })
    .from(plantCertificates)
    .innerJoin(
      plantAssets,
      and(
        eq(plantAssets.tenantId, plantCertificates.tenantId),
        eq(plantAssets.id, plantCertificates.assetId),
      ),
    )
    .where(
      and(
        inArray(plantCertificates.status, ['pending_verification', 'verified']),
        isNull(plantAssets.demobilisedOn),
      ),
    )
    .orderBy(asc(plantCertificates.validTo), asc(plantCertificates.ref))
    .limit(limit);
}

export async function findCertificate(
  tx: TenantTransaction,
  id: string,
): Promise<StoredCertificate | undefined> {
  const [row] = await tx.select().from(plantCertificates).where(eq(plantCertificates.id, id));
  return row;
}

export function movesOf(tx: TenantTransaction, assetId: string): Promise<StoredMove[]> {
  return tx
    .select()
    .from(plantAssetMoves)
    .where(eq(plantAssetMoves.assetId, assetId))
    .orderBy(desc(plantAssetMoves.movedAt), desc(plantAssetMoves.id));
}

export function listLocations(tx: TenantTransaction, projectId: string) {
  return tx
    .select({
      id: locationNodes.id,
      code: locationNodes.code,
      nameEn: locationNodes.nameEn,
      nameAr: locationNodes.nameAr,
      removed: sql<boolean>`${locationNodes.deletedAt} is not null`,
    })
    .from(locationNodes)
    .where(eq(locationNodes.projectId, projectId))
    .orderBy(asc(locationNodes.path), asc(locationNodes.id));
}

export async function liveLocation(
  tx: TenantTransaction,
  projectId: string,
  id: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: locationNodes.id })
    .from(locationNodes)
    .where(
      and(
        eq(locationNodes.projectId, projectId),
        eq(locationNodes.id, id),
        isNull(locationNodes.deletedAt),
      ),
    );
  return rows.length === 1;
}
