import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  participants,
  responsibilityRows,
  trades,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type {
  GrantActor,
  RecordGrantService,
} from '../../../platform/grants/record-grant.service.js';
import { READS_EVERY_SUBMITTAL, READS_ITS_TRADES } from './domain/reader-rule.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import { sameDiscipline } from '../../../platform/database/discipline-key.sql.js';

export type ReaderGrants = Pick<RecordGrantService, 'grant'>;

/**
 * The active companies of the project that read a submittal of this discipline without a step of
 * it, each once. A design office answers for a trade when an active responsibility row names one of
 * its appointments for the trade whose code is the discipline's.
 */
export async function readerCompanies(
  tx: TenantTransaction,
  projectId: string,
  disciplineCode: string | null,
): Promise<string[]> {
  const answersForTrade = exists(
    tx
      .select({ id: responsibilityRows.id })
      .from(responsibilityRows)
      .innerJoin(trades, eq(trades.id, responsibilityRows.tradeId))
      .where(
        and(
          eq(responsibilityRows.projectId, participants.projectId),
          eq(responsibilityRows.responsibleParticipantId, participants.id),
          eq(responsibilityRows.status, 'active'),
          isNull(responsibilityRows.deletedAt),
          sameDiscipline(trades.code, disciplineCode ?? ''),
        ),
      ),
  );
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        or(
          inArray(participants.partyType, [...READS_EVERY_SUBMITTAL]),
          and(inArray(participants.partyType, [...READS_ITS_TRADES]), answersForTrade),
        ),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(participants.organisationId);
  return rows.map((row) => row.orgId);
}

/** Only the originator may pass a record on. */
export async function actsAsOriginator(
  tx: TenantTransaction,
  submittalId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.recordType, SUBMITTAL_RECORD_TYPE),
        eq(recordPartyGrant.recordId, submittalId),
        eq(recordPartyGrant.grantRole, 'originator'),
        sql`${recordPartyGrant.orgId} = nullif(current_setting('app.party_org_id', true), '')::uuid`,
      ),
    );
  return rows.length > 0;
}

/**
 * Gives the submittal and one revision to each company that holds neither role on it already. A
 * company that reviews keeps the grant of its step. The transaction is scoped to the originator.
 */
export async function shareWithReaders(
  tx: TenantTransaction,
  grants: ReaderGrants,
  actor: GrantActor | 'system',
  { submittalId, revisionId }: { readonly submittalId: string; readonly revisionId: string },
  orgIds: readonly string[],
): Promise<void> {
  for (const [recordType, recordId] of [
    [SUBMITTAL_RECORD_TYPE, submittalId],
    [SUBMITTAL_REVISION_RECORD_TYPE, revisionId],
  ] as const) {
    const held = await tx
      .select({ orgId: recordPartyGrant.orgId })
      .from(recordPartyGrant)
      .where(
        and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, recordId)),
      );
    const holders = new Set(held.map((row) => row.orgId));
    for (const orgId of orgIds.filter((id) => !holders.has(id))) {
      await grants.grant(tx, actor, { recordType, recordId, orgId, grantRole: 'copy' });
    }
  }
}
