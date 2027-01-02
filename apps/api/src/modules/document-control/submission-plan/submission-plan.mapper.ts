import type { SubmissionPlanItem } from '@pm/contracts';
import { derivedDates } from './domain/plan-dates.js';
import type { PlanCaller } from './submission-plan.access.js';
import type { ReadPlanItem } from './submission-plan.repository.js';

export function toPlanItem(
  { item, systemCode, responsibleName, subcontractorName, submitted, unseen }: ReadPlanItem,
  caller: PlanCaller,
  today: string,
): SubmissionPlanItem {
  const withdrawn = item.status === 'withdrawn';
  return {
    id: item.id,
    kind: item.kind,
    titleEn: item.titleEn,
    titleAr: item.titleAr,
    systemId: item.systemId,
    responsibleOrgId: item.responsibleOrgId,
    systemCode,
    responsibleName,
    subcontractorOrgId: item.subcontractorOrgId,
    subcontractorName,
    plannedSubmitDate: item.plannedSubmitDate,
    reviewDays: item.reviewDays,
    leadTimeDays: item.leadTimeDays,
    requiredOnSiteDate: item.requiredOnSiteDate,
    ...derivedDates({ ...item, submitted, unseen, withdrawn }, today),
    submittalId: item.submittalId,
    status: item.status,
    mayEdit: !withdrawn && caller.mayPlan && item.responsibleOrgId === caller.orgId,
    rowVersion: item.rowVersion,
  };
}
