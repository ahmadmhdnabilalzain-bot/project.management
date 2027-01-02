/** The places, work breakdown and companies a site safety record names. Runs inside `withScope`. */
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface CompanyName {
  readonly en: string;
  readonly ar: string | null;
}

export class HsePlaces {
  async places(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ readonly id: string; readonly path: string }[]> {
    return tx
      .select({ id: locationNodes.id, path: locationNodes.path })
      .from(locationNodes)
      .where(eq(locationNodes.projectId, projectId));
  }

  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const [row] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return row?.path ?? null;
  }

  async isWbsNode(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, id), isNull(wbsNodes.deletedAt)),
      );
    return rows.length > 0;
  }

  async companyNames(
    tx: TenantTransaction,
    organisationIds: readonly string[],
  ): Promise<Map<string, CompanyName>> {
    if (organisationIds.length === 0) return new Map();
    const rows = await tx
      .select({
        id: organisations.id,
        en: organisations.legalNameEn,
        ar: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...new Set(organisationIds)]));
    return new Map(rows.map(({ id, en, ar }) => [id, { en, ar }]));
  }

  /** Every company on the project, by name: the removed ones are left out. */
  async companiesOf(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ readonly organisationId: string; readonly name: CompanyName }[]> {
    const rows = await tx
      .selectDistinct({
        id: organisations.id,
        en: organisations.legalNameEn,
        ar: organisations.legalNameAr,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          ne(participants.status, 'removed'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(organisations.legalNameEn, organisations.id);
    return rows.map(({ id, en, ar }) => ({ organisationId: id, name: { en, ar } }));
  }

  /** The appointment of a company on the project; null when it has none. */
  async participantOf(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          ne(participants.status, 'removed'),
          isNull(participants.deletedAt),
        ),
      );
    return row?.id ?? null;
  }
}
