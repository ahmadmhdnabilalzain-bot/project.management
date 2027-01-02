/** What a signature on the decision of a deviation stands for, and who reads it. */
import type { EngineRecordSource } from '../../signatures/services/engine-record-signing.js';
import { readsApproval } from '../approval/reads-approval.js';
import { DEVIATION_RECORD_TYPE } from './approval-chain.js';
import * as repository from './deviation.repository.js';

export function deviationSigningSource(): EngineRecordSource {
  return {
    recordType: DEVIATION_RECORD_TYPE,
    recordClass: 'WSH',
    snapshotSchemaVersion: 1,
    async load(tx, { recordId, forUpdate }) {
      const row = await repository.findDeviation(tx, recordId, { lock: forUpdate });
      // A finding without a reference is not yet assessed, and nothing on it is signed.
      if (row?.ref == null) return undefined;
      const cost = await repository.findCost(tx, row.id);
      return {
        ref: row.ref,
        projectId: row.projectId,
        rowVersion: row.rowVersion,
        title: { en: row.titleEn, ar: row.titleAr },
        // Row security gives the cost to the two contracting parties only; without it a deviation
        // that has one is not signed.
        fullyVisible: !row.hasCost || cost !== undefined,
        fields: {
          contractId: row.contractId,
          ref: row.ref,
          titleEn: row.titleEn,
          titleAr: row.titleAr,
          description: row.description,
          category: row.category,
          severity: row.severity,
          affectsAuthorityApproval: row.affectsAuthorityApproval,
          sourceKind: row.sourceKind,
          sourceRecordId: row.sourceRecordId,
          sourceRevisionNo: row.sourceRevisionNo,
          specSectionRef: row.specSectionRef,
          disciplineCode: row.disciplineCode,
          locationNodeId: row.locationNodeId,
          raisedByOrgId: row.raisedByOrgId,
          // Stays with the signer's company, in the private half of the evidence.
          cost:
            cost === undefined
              ? null
              : {
                  // Unguessable, so that the hash every party reads does not give the amount away.
                  salt: cost.signingSalt,
                  currency: cost.currency,
                  costImpactMinor: cost.costImpactMinor.toString(),
                  contractorShareMinor: cost.contractorShareMinor?.toString() ?? null,
                  notes: cost.notes,
                },
        },
      };
    },
    async read(tx, { principal, projectId, recordId }) {
      const row = await repository.findDeviation(tx, recordId);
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
