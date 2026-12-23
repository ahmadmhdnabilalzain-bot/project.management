/** What a caller is shown of a request (design 04 §2.2): everything, the status only, or nothing. */
import type { InspectionDetail, InspectionList, InspectionSummary } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import { may, reachOf, visibilityOf } from './inspection.access.js';
import { inspectionNotFound } from './inspection.errors.js';
import type { AttemptRow, InspectionRepository, StoredRequest } from './inspection.repository.js';

export interface Caller {
  readonly principal: Principal;
  readonly projectId: string;
}

/** The open step of a workflow instance, for whoever may decide it. */
export type OpenStepOf = (
  tx: TenantTransaction,
  instanceId: string,
  organisationId: string,
  userId: string,
) => Promise<{ readonly stepId: string; readonly rowVersion: number } | null>;

export const summaryOf = (
  request: StoredRequest,
  scheduledFor: Date | null,
): InspectionSummary => ({
  id: request.id,
  ref: request.ref,
  status: request.status as InspectionSummary['status'],
  disciplineCode: request.disciplineCode,
  wbsNodeId: request.wbsNodeId,
  locationNodeId: request.locationNodeId,
  ownerOrgId: request.ownerOrgId,
  counterpartOrgId: request.counterpartOrgId,
  attemptNo: request.currentAttemptNo,
  scheduledFor: scheduledFor?.toISOString() ?? null,
  rowVersion: request.rowVersion,
});

/** What one attempt came to, if anything yet. */
function decisionOf(attempt: AttemptRow, agreed: Date | undefined): InspectionDetail['decisions'] {
  const { attemptNo, result, inspectedAt, returnedAt } = attempt;
  const agreedFor = agreed?.toISOString() ?? null;
  if (result !== null && inspectedAt !== null) {
    const outcome = result as InspectionDetail['decisions'][number]['outcome'];
    const comment = attempt.resultComment;
    return [{ attemptNo, outcome, comment, at: inspectedAt.toISOString(), agreedFor }];
  }
  if (returnedAt !== null) {
    const comment = attempt.returnedReason;
    const at = returnedAt.toISOString();
    return [{ attemptNo, outcome: 'returned', comment, at, agreedFor }];
  }
  return [];
}

export class InspectionReads {
  constructor(
    private readonly repository: InspectionRepository,
    private readonly openStepOf: OpenStepOf,
  ) {}

  /** A request the caller may see at all, with how much of it; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ) {
    const request = await this.repository.find(tx, id, options);
    if (request?.projectId !== projectId) throw inspectionNotFound();
    const visibility = visibilityOf(principal, projectId, request);
    if (visibility === 'hidden') throw inspectionNotFound();
    return {
      request,
      isInvolved: visibility === 'full',
      readsDetail: visibility === 'full' || visibility === 'read_only',
    };
  }

  /** A page of what the caller may see. The query holds the filter: hidden rows are not read. */
  async list(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    filter: { readonly status?: string | undefined; readonly after?: InstantPosition | undefined },
    limit: number,
  ): Promise<{ items: InspectionList['items']; next: InstantPosition | null }> {
    const places = await this.repository.places(tx, projectId);
    const reach = reachOf(principal, projectId, places);
    const rows = await this.repository.list(tx, projectId, reach, filter, limit + 1);
    const shown = rows.slice(0, limit);
    const next = rows.length > limit ? (shown.at(-1)?.position ?? null) : null;
    const times = await this.repository.scheduledTimes(
      tx,
      shown.map((row) => row.id),
    );
    return { items: shown.map((row) => summaryOf(row, times.get(row.id) ?? null)), next };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<InspectionDetail> {
    const { request, isInvolved, readsDetail } = await this.visible(tx, caller, id);
    const { principal } = caller;
    const attempt = await this.repository.attempt(tx, request);
    const scheduled = await this.repository.scheduledTimes(tx, [request.id]);
    const isInspector = principal.orgId === request.counterpartOrgId;
    // An attempt that was not sent stays inside the company that is writing it.
    const readsAttempt =
      readsDetail && (principal.orgId === request.ownerOrgId || attempt.submittedAt !== null);
    const attempts = readsDetail ? await this.repository.attempts(tx, request.id) : [];
    const agreed = await this.repository.agreedTimes(
      tx,
      attempts.map((one) => one.id),
    );
    const items = readsAttempt ? await this.repository.items(tx, attempt.id) : [];
    const slots = readsDetail ? await this.repository.slots(tx, attempt.id) : [];
    const actions = readsDetail ? await this.repository.actions(tx, attempt.id) : [];
    const openStep =
      isInspector &&
      request.workflowInstanceId !== null &&
      may(principal, caller.projectId, 'wir:inspect', request)
        ? await this.openStepOf(tx, request.workflowInstanceId, principal.orgId, principal.userId)
        : null;
    return {
      ...summaryOf(request, scheduled.get(request.id) ?? null),
      noItpReason: readsDetail ? request.noItpReason : null,
      notes: readsAttempt ? attempt.notes : null,
      lang: attempt.lang as InspectionDetail['lang'],
      result: attempt.result as InspectionDetail['result'],
      decisions: attempts.flatMap((one) => decisionOf(one, agreed.get(one.id))),
      isInvolved,
      checklist: items.map((item) => ({
        itemKey: item.itemKey,
        textEn: item.textEn,
        textAr: item.textAr,
        mandatory: item.mandatory,
        requesterAnswer:
          item.requesterAnswer as InspectionDetail['checklist'][number]['requesterAnswer'],
        requesterNaReason: item.requesterNaReason,
        // The inspector's answers are theirs until the result is recorded.
        inspectorAnswer: (isInspector || attempt.result !== null
          ? item.inspectorAnswer
          : 'unanswered') as InspectionDetail['checklist'][number]['inspectorAnswer'],
        inspectorNaReason: isInspector || attempt.result !== null ? item.inspectorNaReason : null,
        inspectorComment: isInspector || attempt.result !== null ? item.inspectorComment : null,
      })),
      slots: slots.map((slot) => ({
        kind: slot.kind as InspectionDetail['slots'][number]['kind'],
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
        byOrgId: slot.actorOrgId,
        at: slot.at.toISOString(),
      })),
      commentActions: actions
        .filter((action) => isInspector || action.issuedAt !== null)
        .map((action) => ({
          id: action.id,
          text: action.text,
          lang: action.lang as InspectionDetail['lang'],
          dueOn: action.dueOn,
          status: action.status as InspectionDetail['commentActions'][number]['status'],
          isIssued: action.issuedAt !== null,
          rowVersion: action.rowVersion,
        })),
      openStep,
    };
  }
}
