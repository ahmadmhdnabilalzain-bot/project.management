/** The statements of the register. Row security decides what each company is given. */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { organisations } from '../../platform/database/schema/organisations.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import { risk, RISK_RECORD_TYPE } from './persistence/schema.js';

export type StoredRisk = typeof risk.$inferSelect;

export interface Company {
  readonly organisationId: string;
  readonly organisationName: string;
  readonly organisationNameAr: string | null;
}

const COMPANY = {
  organisationId: organisations.id,
  organisationName: organisations.legalNameEn,
  organisationNameAr: organisations.legalNameAr,
};

export async function findRisk(
  tx: TenantTransaction,
  riskId: string,
  { lock = false } = {},
): Promise<StoredRisk | undefined> {
  const query = tx.select().from(risk).where(eq(risk.id, riskId));
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

/** Open before closed, then the highest score, then the newest. */
export function listRisks(tx: TenantTransaction, limit: number): Promise<StoredRisk[]> {
  return tx
    .select()
    .from(risk)
    .orderBy(
      sql`(${risk.status} = 'closed')`,
      sql`${risk.probability} * ${risk.impact} desc`,
      desc(risk.createdAt),
      asc(risk.id),
    )
    .limit(limit);
}

export async function companiesById(
  tx: TenantTransaction,
  organisationIds: readonly string[],
): Promise<ReadonlyMap<string, Company>> {
  if (organisationIds.length === 0) return new Map();
  const rows = await tx
    .select(COMPANY)
    .from(organisations)
    .where(inArray(organisations.id, [...new Set(organisationIds)]));
  return new Map(rows.map((row) => [row.organisationId, row]));
}

/** The other companies of the project that have a login: who a risk can be shared with. */
export function shareableCompanies(
  tx: TenantTransaction,
  projectId: string,
  ownOrgId: string,
): Promise<Company[]> {
  return tx
    .selectDistinct(COMPANY)
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        ne(participants.organisationId, ownOrgId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        sql`${participants.deletedAt} is null`,
      ),
    )
    .orderBy(asc(organisations.legalNameEn));
}

/** The companies that hold a read grant on the risk. */
export async function sharedOrgIds(tx: TenantTransaction, riskId: string): Promise<string[]> {
  const rows = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.recordType, RISK_RECORD_TYPE),
        eq(recordPartyGrant.recordId, riskId),
        eq(recordPartyGrant.grantRole, 'copy'),
      ),
    );
  return rows.map((row) => row.orgId);
}

/** Serialises the numbering of one company's risks on a project until the transaction ends. */
export async function nextRiskNumber(
  tx: TenantTransaction,
  projectId: string,
  ownerOrgId: string,
): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`risk:${projectId}:${ownerOrgId}`}, 0))`,
  );
  const [row] = await tx
    .select({ last: sql<number>`coalesce(max(${risk.riskNo}), 0)::int` })
    .from(risk)
    .where(and(eq(risk.projectId, projectId), eq(risk.ownerOrgId, ownerOrgId)));
  return (row?.last ?? 0) + 1;
}
