/** What a caller is shown of a request (design 04 §2.2): everything, the status only, or nothing. */
import {
  INSPECTION_LIMITS,
  type InspectionChoices,
  type InspectionDetail,
  type InspectionList,
  type InspectionSummary,
} from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import { actionsFor, outcomesFor } from './inspection.actions.js';
import {
  anywhereResource,
  may,
  raisableDisciplines,
  reachOf,
  visibilityOf,
} from './inspection.access.js';
import { inspectionNotFound } from './inspection.errors.js';
import { WIR_STEP } from './inspection-chain.js';
import { usablePlanPoints } from './plan-point-choices.js';
import { companyNames, lookup, projectNodes } from './inspection.names.js';
import type { HoldPointRepository } from './hold-point.repository.js';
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

/** An inspection's open step also names its key, which says what kind of decision it is. */
export type InspectionStepOf = (...at: Parameters<OpenStepOf>) => Promise<{
  readonly stepId: string;
  readonly stepKey: string;
  readonly rowVersion: number;
} | null>;

/** How a set of requests is summarised, with the names a screen shows. */
async function naming(
  tx: TenantTransaction,
  projectId: string,
  requests: readonly StoredRequest[],
  times: ReadonlyMap<string, Date>,
) {
  const nodes = await projectNodes(tx, projectId);
  const location = lookup(nodes.locations);
  const workPackage = lookup(nodes.workPackages);
  const company = await companyNames(
    tx,
    requests.flatMap((one) => [one.ownerOrgId, one.counterpartOrgId ?? one.ownerOrgId]),
  );
  const of = (request: StoredRequest): InspectionSummary => ({
    id: request.id,
    ref: request.ref,
    status: request.status as InspectionSummary['status'],
    disciplineCode: request.disciplineCode,
    wbsNodeId: request.wbsNodeId,
    locationNodeId: request.locationNodeId,
    location: location(request.locationNodeId),
    workPackage: workPackage(request.wbsNodeId),
    ownerOrgId: request.ownerOrgId,
    ownerName: company(request.ownerOrgId),
    counterpartOrgId: request.counterpartOrgId,
    attemptNo: request.currentAttemptNo,
    scheduledFor: times.get(request.id)?.toISOString() ?? null,
    rowVersion: request.rowVersion,
  });
  return { of, company };
}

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

/** What the client reads while a request is redrafted: the last send, no word of the redraft. */
function asLastSent(request: StoredRequest, sent: AttemptRow): StoredRequest {
  const status = sent.returnedAt === null ? (sent.result ?? request.status) : 'returned';
  return { ...request, status, currentAttemptNo: sent.attemptNo, rowVersion: 1 };
}

/**
 * Which attempt a caller reads. Outside the company that writes it, an attempt that was never sent
 * is read as the one before it, and its own words are not shown.
 */
export function readingOf(
  principal: Principal,
  request: StoredRequest,
  current: AttemptRow,
  lastSent: AttemptRow | undefined,
) {
  const unsent = principal.orgId !== request.ownerOrgId && current.submittedAt === null;
  const sent = unsent ? lastSent : undefined;
  const hidesRedraft = sent !== undefined && request.status === 'draft';
  const attempt = hidesRedraft ? sent : current;
  // An attempt that was not sent stays inside the company that is writing it.
  return { sent, hidesRedraft, attempt, showsAttempt: !unsent || hidesRedraft };
}

export class InspectionReads {
  constructor(
    private readonly repository: InspectionRepository,
    private readonly openStepOf: InspectionStepOf,
    private readonly holdPoints: HoldPointRepository,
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
    const client = principal.partyType === 'developer';
    const items = await this.summaries(tx, projectId, shown, client);
    return { items, next };
  }

  private async summaries(
    tx: TenantTransaction,
    projectId: string,
    requests: readonly StoredRequest[],
    client: boolean,
  ): Promise<InspectionSummary[]> {
    const seen: StoredRequest[] = [];
    for (const request of requests) {
      const redraft = client && request.status === 'draft';
      const sent = redraft ? await this.lastSent(tx, request.id) : undefined;
      seen.push(sent ? asLastSent(request, sent) : request);
    }
    const times = await this.repository.scheduledTimes(tx, seen);
    const { of } = await naming(tx, projectId, seen, times);
    return seen.map(of);
  }

  private async lastSent(tx: TenantTransaction, requestId: string) {
    const attempts = await this.repository.attempts(tx, requestId);
    return attempts.findLast((attempt) => attempt.submittedAt !== null);
  }

  /** What a new request may name, for whoever raises one. */
  async choices(tx: TenantTransaction, caller: Caller): Promise<InspectionChoices> {
    const { principal, projectId } = caller;
    const raises = principal.partyType === 'contractor' || principal.partyType === 'subcontractor';
    const resource = anywhereResource(principal, projectId, 'wir:create');
    const canCreate =
      raises && decide({ principal, permission: 'wir:create', resource }).effect === 'allow';
    if (!canCreate) {
      const none = { disciplines: [], anyDiscipline: false, locations: [], workPackages: [] };
      return { canCreate, ...none, planPoints: [] };
    }
    const appointed = await this.repository.appointedDisciplines(tx, projectId);
    const nodes = await projectNodes(tx, projectId);
    // Only places the caller's own trade and area reach; the write checks the trade again.
    const mayRaiseAt = (path: string) => {
      const at = anywhereResource(principal, projectId, 'wir:create');
      return (
        decide({
          principal,
          permission: 'wir:create',
          resource: { ...at, locationPath: path },
        }).effect === 'allow'
      );
    };
    const namable = (list: typeof nodes.locations) =>
      list.filter((one) => one.isNamable).slice(0, INSPECTION_LIMITS.choices);
    const raisable = raisableDisciplines(principal, projectId, appointed);
    const workPackages = namable(nodes.workPackages);
    return {
      canCreate,
      ...raisable,
      locations: namable(nodes.locations.filter((one) => mayRaiseAt(one.path))).map((x) => x.node),
      workPackages: workPackages.map((one) => one.node),
      planPoints: await usablePlanPoints(this.holdPoints, tx, {
        projectId,
        ownerOrgId: principal.orgId,
        raisable,
        tree: nodes.workPackages,
      }),
    };
  }

  private async planPoint(
    tx: TenantTransaction,
    { projectId, itpPointId }: StoredRequest,
  ): Promise<InspectionDetail['itpPoint']> {
    if (itpPointId === null) return null;
    const point = await this.holdPoints.point(tx, projectId, itpPointId);
    if (point === null) return null;
    const releasedAt = await this.holdPoints.releasedAt(tx, point.pointId);
    return {
      itpId: point.planId,
      itpRef: point.planRef,
      pointId: point.pointId,
      stepNo: point.stepNo,
      pointType: point.pointType,
      title: point.title,
      releasedAt: releasedAt?.toISOString() ?? null,
    };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<InspectionDetail> {
    const { request, isInvolved, readsDetail } = await this.visible(tx, caller, id);
    const { principal } = caller;
    const current = await this.repository.attempt(tx, request);
    const isRequester = principal.orgId === request.ownerOrgId;
    const lastSent =
      !isRequester && current.submittedAt === null
        ? await this.lastSent(tx, request.id)
        : undefined;
    const { sent, hidesRedraft, attempt, showsAttempt } = readingOf(
      principal,
      request,
      current,
      lastSent,
    );
    const shown = hidesRedraft && sent ? asLastSent(request, sent) : request;
    const scheduled = await this.repository.scheduledTimes(tx, [shown]);
    const { of, company } = await naming(tx, caller.projectId, [shown], scheduled);
    const itpPoint = readsDetail ? await this.planPoint(tx, request) : null;
    const isInspector = principal.orgId === request.counterpartOrgId;
    const status = request.status as InspectionDetail['status'];
    const allows = (permission: Permission) =>
      may(principal, caller.projectId, permission, request);
    const readsAttempt = readsDetail && showsAttempt;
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
    const latest = slots.at(-1);
    return {
      ...of(shown),
      counterpartName: request.counterpartOrgId === null ? null : company(request.counterpartOrgId),
      actions: isInvolved
        ? actionsFor({
            status,
            isRequester,
            isInspector,
            isSender: attempt.submittedBy === principal.userId,
            isFirstAttempt: request.currentAttemptNo === 1,
            latestSlot: latest && {
              kind: latest.kind as InspectionDetail['slots'][number]['kind'],
              startsAt: latest.startsAt,
              endsAt: latest.endsAt,
            },
            may: allows,
          })
        : [],
      noItpReason: readsDetail ? (sent ? sent.sentNoItpReason : request.noItpReason) : null,
      notes: readsAttempt ? attempt.notes : null,
      lang: (sent ?? attempt).lang as InspectionDetail['lang'],
      itpPoint,
      result: attempt.result as InspectionDetail['result'],
      decisions: attempts.flatMap((one) => decisionOf(one, agreed.get(one.id))),
      isInvolved,
      isStatusOnly: !readsDetail,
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
          actions: [
            ...(action.status === 'open' &&
            action.issuedAt !== null &&
            isRequester &&
            allows('wir:edit')
              ? (['done'] as const)
              : []),
            ...(action.status === 'done' &&
            isInspector &&
            action.doneBy !== principal.userId &&
            allows('wir:approve')
              ? (['accept'] as const)
              : []),
          ],
        })),
      openStep: openStep && {
        stepId: openStep.stepId,
        rowVersion: openStep.rowVersion,
        outcomes: outcomesFor(status),
        signatureRequired: openStep.stepKey === WIR_STEP.release,
      },
    };
  }
}
