import type { CorrespondenceDetail, CorrespondenceResponse } from '@pm/contracts';
import { actionsFor, isAcknowledgementLate, isReplyLate } from './domain/correspondence-rules.js';
import type {
  Correspondence,
  CorrespondenceAccess,
  CorrespondenceThread,
} from './correspondence.model.js';

export interface CorrespondenceViewer {
  readonly access: CorrespondenceAccess;
  readonly now: Date;
}

export const positionOf = (record: Correspondence) => ({
  state: record.state,
  kind: record.kind,
  effectStated: record.costEffect !== null,
});

export function toCorrespondenceResponse(
  record: Correspondence,
  { access, now }: CorrespondenceViewer,
): CorrespondenceResponse {
  // When the recipient first opened it is between the two companies.
  const isOneOfTheTwo =
    record.ownerOrgId === access.orgId || record.addressedOrgId === access.orgId;
  return {
    id: record.id,
    kind: record.kind,
    reference: record.ref,
    state: record.state,
    subject: record.subject,
    body: record.body,
    lang: record.lang,
    disciplineCode: record.disciplineCode,
    locationNodeId: record.locationNodeId,
    fromOrganisationId: record.ownerOrgId,
    fromOrganisationName: record.ownerOrgName,
    toOrganisationId: record.addressedOrgId,
    toOrganisationName: record.addressedOrgName,
    copyTo: [...record.copyTo],
    repliesToId: record.repliesToId,
    yourReference: record.yourReference,
    replyBy: record.replyBy,
    contractualNotice: record.contractualNotice,
    noticeClause: record.noticeClause,
    sentAt: record.sentAt?.toISOString() ?? null,
    acknowledgeBy: record.acknowledgeBy,
    firstViewedAt: isOneOfTheTwo ? (record.firstViewedAt?.toISOString() ?? null) : null,
    acknowledgedAt: record.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByName: record.acknowledgedByName,
    acknowledgementLate: isAcknowledgementLate(record.state, record.acknowledgeBy, now),
    replyLate: isReplyLate(record.state, record.replyBy, now),
    costEffect: record.costEffect,
    timeEffect: record.timeEffect,
    closedAt: record.closedAt?.toISOString() ?? null,
    voidReason: record.voidReason,
    rowVersion: record.rowVersion,
    actions: actionsFor(positionOf(record), {
      mayEdit: access.mayEdit(record),
      maySend: access.maySend(record),
      mayAcknowledge: access.mayAcknowledge(record),
      mayReply: access.mayReply(record),
    }),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export const toCorrespondenceDetail = (
  { record, repliesTo, replies }: CorrespondenceThread,
  viewer: CorrespondenceViewer,
): CorrespondenceDetail => ({
  ...toCorrespondenceResponse(record, viewer),
  repliesTo,
  replies: [...replies],
});
