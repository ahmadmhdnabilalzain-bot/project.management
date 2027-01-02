import type { DecisionDetail, DecisionResponse, DecisionUpdateList } from '@pm/contracts';
import { civilDate, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../platform/calendar/working-calendar.js';
import type { Decision, DecisionAccess } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import type { DecisionWithParts } from './decision.service.js';

export interface DecisionViewer {
  readonly access: DecisionAccess;
  /** The working days of the tenant, read with the decisions. */
  readonly calendar: WorkingCalendar;
  readonly now: Date;
}

/** Working days past the due date while undecided; the stored count once decided. */
export function daysLate(
  decision: Decision,
  { calendar, now }: Pick<DecisionViewer, 'calendar' | 'now'>,
): number {
  if (decision.status === 'decided') return decision.decidedLateWorkingDays ?? 0;
  if (decision.status !== 'open' && decision.status !== 'returned') return 0;
  const days = calendar.workingDaysBetween(civilDate(decision.dueOn), dubaiDateOf(now));
  return Math.max(days, 0);
}

/** What the company that asked declared: a late critical decision slips handover. */
export const declaredSlipDays = (decision: Decision, late: number): number =>
  decision.criticalToHandover ? Math.ceil(late * decision.slipDaysPerDayLate) : 0;

/** What this person may do with the decision now; the routes check the same again. */
function actionsOf(decision: Decision, access: DecisionAccess): DecisionResponse['actions'] {
  const { status } = decision;
  const own = status === 'draft' || status === 'returned';
  const asked = status === 'open' && access.organisationId === decision.addressedOrgId;
  const offered = [
    ['edit', own && access.mayEdit(decision)],
    ['submit', own && access.maySubmit(decision)],
    ['answer', asked && access.mayAnswer(decision)],
    ['return', asked && access.mayAnswer(decision)],
    ['withdraw', (own || status === 'open') && access.mayWithdraw(decision)],
    [
      'supersede',
      status === 'decided' &&
        decision.supersededByDecisionId === null &&
        access.maySupersede(decision),
    ],
  ] as const;
  return offered.filter(([, allowed]) => allowed).map(([action]) => action);
}

export function toDecisionResponse(decision: Decision, viewer: DecisionViewer): DecisionResponse {
  const late = daysLate(decision, viewer);
  return {
    id: decision.id,
    reference: decision.ref,
    status: decision.status as DecisionResponse['status'],
    titleEn: decision.titleEn,
    titleAr: decision.titleAr,
    category: decision.category as DecisionResponse['category'],
    responseKind: decision.responseKind as DecisionResponse['responseKind'],
    description: decision.description,
    lang: decision.lang as DecisionResponse['lang'],
    sourceKind: decision.sourceKind as DecisionResponse['sourceKind'],
    sourceRefId: decision.sourceRefId,
    raisedByOrganisationId: decision.ownerOrgId,
    raisedByOrganisationName: decision.raisedByOrgName,
    affectedOrganisationId: decision.affectedOrgId,
    affectedOrganisationName: decision.affectedOrgName,
    addressedOrganisationId: decision.addressedOrgId,
    addressedOrganisationName: decision.addressedOrgName,
    wbsNodeId: decision.wbsNodeId,
    locationNodeId: decision.locationNodeId,
    disciplineCode: decision.disciplineCode,
    leadTimeWorkingDays: decision.leadTimeWorkingDays,
    dueDate: decision.dueOn,
    activityPlannedStart: decision.activityPlannedStart,
    dueBasis: decision.dueBasis as DecisionResponse['dueBasis'],
    dueReasonCode: decision.dueReasonCode as DecisionResponse['dueReasonCode'],
    effectAreas: decision.effectAreas as DecisionResponse['effectAreas'],
    criticalToHandover: decision.criticalToHandover,
    slipDaysPerDayLate: decision.slipDaysPerDayLate,
    hasCostIfLate: decision.hasCostIfLate,
    lateEffectText: decision.lateEffectText,
    lateEffectLang: decision.lateEffectLang as DecisionResponse['lateEffectLang'],
    daysLate: late,
    declaredSlipDays: declaredSlipDays(decision, late),
    effectBasis: 'declared',
    rowVersion: decision.rowVersion,
    overdue: decision.status !== 'decided' && late > 0,
    selectedOptionId: decision.selectedOptionId,
    decisionNote: decision.decisionNote,
    decisionNoteLang: decision.decisionNoteLang as DecisionResponse['decisionNoteLang'],
    decidedAt: decision.decidedAt?.toISOString() ?? null,
    questionOpenSince: decision.questionOpenSince?.toISOString() ?? null,
    supersedesDecisionId: decision.supersedesDecisionId,
    supersededByDecisionId: decision.supersededByDecisionId,
    actions: actionsOf(decision, viewer.access),
    createdAt: decision.createdAt.toISOString(),
    updatedAt: decision.updatedAt.toISOString(),
  };
}

export function toDecisionDetail(
  { decision, options, links, files, sentAt }: DecisionWithParts,
  viewer: DecisionViewer,
): DecisionDetail {
  return {
    ...toDecisionResponse(decision, viewer),
    options: options.map((option) => ({
      id: option.id,
      optionNo: option.optionNo,
      labelEn: option.labelEn,
      labelAr: option.labelAr,
      description: option.description,
      lang: option.lang as DecisionDetail['lang'],
      recommended: option.recommended,
    })),
    links: links.map((link) => ({
      id: link.id,
      linkedKind: link.linkedKind as DecisionDetail['links'][number]['linkedKind'],
      linkedId: link.linkedId,
      relation: link.relation as DecisionDetail['links'][number]['relation'],
    })),
    // Another company sees the entry of a file once the file has gone out, as with the file itself.
    files: (decision.ownerOrgId === viewer.access.organisationId
      ? files
      : files.filter(
          ({ createdAt }) => createdAt === undefined || (sentAt !== null && createdAt <= sentAt),
        )
    ).map((file) => ({
      id: file.id,
      attachmentId: file.attachmentId,
      role: file.role as DecisionDetail['files'][number]['role'],
      optionId: file.optionId,
    })),
  };
}

export function toDecisionUpdates(
  updates: Awaited<ReturnType<DecisionRepository['updates']>>,
): DecisionUpdateList {
  return {
    data: updates.map((update) => ({
      id: update.id,
      kind: update.kind as DecisionUpdateList['data'][number]['kind'],
      dueDateBefore: update.dueOnBefore,
      dueDateAfter: update.dueOnAfter,
      reasonCode: update.reasonCode,
      body: update.body,
      bodyLang: update.lang as DecisionUpdateList['data'][number]['bodyLang'],
      organisationId: update.orgId,
      at: update.at.toISOString(),
    })),
  };
}
