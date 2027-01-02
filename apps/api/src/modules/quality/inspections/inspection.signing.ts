/** What the consultant's signature on a hold point release stands for, and who reads it. */
import type { EngineRecordSource } from '../../signatures/services/engine-record-signing.js';
import type { HoldPointRepository } from './hold-point.repository.js';
import type { InspectionRepository } from './inspection.repository.js';
import { INSPECTION_RECORD_TYPE } from './inspection.service.js';

export function inspectionSigningSource(
  repository: InspectionRepository,
  holdPoints: HoldPointRepository,
): EngineRecordSource {
  return {
    recordType: INSPECTION_RECORD_TYPE,
    recordClass: 'WSH',
    snapshotSchemaVersion: 1,
    async load(tx, { recordId, forUpdate }) {
      const request = await repository.find(tx, recordId, { lock: forUpdate });
      // Only a hold point asks for a signature, and a draft holds nothing to sign.
      if (request === null || request.itpPointId === null || request.status === 'draft') {
        return undefined;
      }
      const point = await holdPoints.point(tx, request.projectId, request.itpPointId);
      if (point === null) return undefined;
      const attempt = await repository.attempt(tx, request);
      const items = await repository.items(tx, attempt.id);
      const title = `${point.planRef} / ${String(point.stepNo)}: ${point.title}`;
      return {
        ref: request.ref,
        projectId: request.projectId,
        rowVersion: request.rowVersion,
        title: { en: title, ar: title },
        fullyVisible: true,
        fields: {
          ref: request.ref,
          disciplineCode: request.disciplineCode,
          wbsNodeId: request.wbsNodeId,
          locationNodeId: request.locationNodeId,
          itpRef: point.planRef,
          itpPointId: point.pointId,
          stepNo: point.stepNo,
          pointTitle: point.title,
          criteria: point.criteria,
          attemptNo: attempt.attemptNo,
          checklist: items.map((item) => ({
            itemKey: item.itemKey,
            requesterAnswer: item.requesterAnswer,
            inspectorAnswer: item.inspectorAnswer,
            inspectorNaReason: item.inspectorNaReason,
            inspectorComment: item.inspectorComment,
          })),
        },
      };
    },
    async read(tx, { principal, projectId, recordId }) {
      const request = await repository.find(tx, recordId);
      if (
        request?.projectId !== projectId ||
        ![request.ownerOrgId, request.counterpartOrgId].includes(principal.orgId)
      ) {
        return undefined;
      }
      return {
        reference: request.ref,
        resource: {
          tenantId: principal.tenantId,
          projectId,
          ownerOrgId: request.ownerOrgId,
          assignedOrgId: principal.orgId,
        },
      };
    },
  };
}
