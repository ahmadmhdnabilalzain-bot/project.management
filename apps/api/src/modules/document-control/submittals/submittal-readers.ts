import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type {
  GrantActor,
  RecordGrantService,
} from '../../../platform/grants/record-grant.service.js';
import { READER_CLASSES } from './domain/reader-rule.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

export type ReaderGrants = Pick<RecordGrantService, 'grant'>;

/** The active companies of the project that read without a step, each once. */
export async function readerCompanies(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyClass, [...READER_CLASSES]),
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
