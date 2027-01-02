/** What the owner's signature on a variation stands for, and who reads it. */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractParties } from '../contracts/index.js';
import type { EngineRecordSource } from '../signatures/services/engine-record-signing.js';
import { VARIATION_RECORD_TYPE } from './approval/variation.rounds.js';
import type { VariationPriceStore } from './variation-price.store.js';
import * as repository from './variation.repository.js';
import type { StoredVariation } from './variation.repository.js';

/** The raising company, and every company on the contract (as `assertCanRead` of the approval). */
async function readsApproval(
  tx: TenantTransaction,
  row: StoredVariation,
  organisationId: string,
): Promise<boolean> {
  if (row.raisedByOrgId === organisationId) return true;
  const ids = (await contractParties(tx, row.contractId)).map((party) => party.participantId);
  if (ids.length === 0) return false;
  const own = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        inArray(participants.id, ids),
        eq(participants.organisationId, organisationId),
        isNull(participants.deletedAt),
      ),
    );
  return own.length > 0;
}

export function variationSigningSource(
  prices: Pick<VariationPriceStore, 'find'>,
): EngineRecordSource {
  return {
    recordType: VARIATION_RECORD_TYPE,
    recordClass: 'WSH',
    // A variation carries money and changes the contract.
    revocationApprovals: 2,
    snapshotSchemaVersion: 1,
    async load(tx, { recordId, forUpdate }) {
      const row = await repository.findVariation(tx, recordId, { lock: forUpdate });
      // A draft has no reference, and nothing on it is signed.
      if (row?.ref == null) return undefined;
      const price = await prices.find(tx, row.id);
      return {
        ref: row.ref,
        projectId: row.projectId,
        rowVersion: row.rowVersion,
        title: { en: row.titleEn, ar: row.titleAr },
        // Row security gives the price to the two contracting parties only; without it a priced
        // variation is not signed.
        fullyVisible: !row.hasCost || price !== undefined,
        fields: {
          contractId: row.contractId,
          ref: row.ref,
          titleEn: row.titleEn,
          titleAr: row.titleAr,
          description: row.description,
          origin: row.origin,
          cause: row.cause,
          timeEffectDaysClaimed: row.timeEffectDaysClaimed,
          affectsCompletion: row.affectsCompletion,
          disciplineCode: row.disciplineCode,
          locationNodeId: row.locationNodeId,
          raisedByOrgId: row.raisedByOrgId,
          submittedAt: row.submittedAt?.toISOString() ?? null,
          // Stays with the signer's company, in the private half of the evidence.
          price:
            price === undefined
              ? null
              : {
                  // Unguessable, so that the hash every party reads does not give the amount away.
                  salt: price.signingSalt,
                  currency: price.currency,
                  quotedMinor: price.quotedMinor?.toString() ?? null,
                  valuationBasis: price.valuationBasis,
                  justification: price.justification,
                },
        },
      };
    },
    async read(tx, { principal, projectId, recordId }) {
      const row = await repository.findVariation(tx, recordId);
      if (row?.ref == null || !(await readsApproval(tx, row, principal.orgId))) return undefined;
      return {
        reference: row.ref,
        resource: {
          tenantId: principal.tenantId,
          projectId,
          ownerOrgId: row.raisedByOrgId,
          assignedOrgId: principal.orgId,
        },
      };
    },
  };
}
