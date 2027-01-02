/** What a caller is shown of a request (design 04 §2.2): everything, the status only, or nothing. */
import {
  INSPECTION_LIMITS,
  type InspectionChoices,
  type InspectionDetail,
  type InspectionList,
  type InspectionMaterial,
  type InspectionSummary,
} from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { Clock } from '../../../platform/events/clock.js';
import { actionsFor, outcomesFor } from './inspection.actions.js';
import {
  anywhereResource,
  mayViewSubmittal,
  offeredMaterials,
  type InspectionKind,
  may,
  disciplinesAt,
  permissionOf,
  raisableDisciplines,
  reachOf,
  visibilityOf,
} from './inspection.access.js';
import { inspectionNotFound } from './inspection.errors.js';
import { companyNames, lookup, projectNodes } from './inspection.names.js';
import type { AttemptRow, InspectionRepository, StoredRequest } from './inspection.repository.js';

export interface Caller {
  readonly principal: Principal;
  readonly projectId: string;
  /** Which inspections this route deals in; a request of the other kind is not there. */
  readonly kind?: InspectionKind;
}

/** The open step of a workflow instance, for whoever may decide it. */
export type OpenStepOf = (
  tx: TenantTransaction,
  instanceId: string,
  organisationId: string,
  userId: string,
) => Promise<{ readonly stepId: string; readonly rowVersion: number } | null>;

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
    return [
      {
        attemptId: attempt.id,
        attemptNo,
        outcome,
        comment,
        at: inspectedAt.toISOString(),
        agreedFor,
      },
    ];
  }
  if (returnedAt !== null) {
    const comment = attempt.returnedReason;
    const at = returnedAt.toISOString();
    return [{ attemptId: attempt.id, attemptNo, outcome: 'returned', comment, at, agreedFor }];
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
    private readonly openStepOf: OpenStepOf,
    private readonly clock: Clock,
  ) {}

  private async delivery(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    requestId: string,
  ): Promise<InspectionMaterial | null> {
    const delivery = await this.repository.material(tx, requestId);
    if (delivery === null) return null;
    const id = delivery.materialSubmittalId;
    const named = id === null ? null : await this.repository.namedSubmittal(tx, projectId, id);
    const submittal =
      named === null
        ? null
        : { ref: named.ref, mayOpen: mayViewSubmittal(principal, projectId, named) };
    return { ...delivery, submittal };
  }

  /** A request the caller may see at all, with how much of it; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId, kind = 'work' }: Caller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ) {
    const request = await this.repository.find(tx, id, options);
    if (request?.projectId !== projectId || request.kind !== kind) throw inspectionNotFound();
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
    { principal, projectId, kind = 'work' }: Caller,
    filter: { readonly status?: string | undefined; readonly after?: InstantPosition | undefined },
    limit: number,
  ): Promise<{ items: InspectionList['items']; next: InstantPosition | null }> {
    const places = await this.repository.places(tx, projectId);
    const reach = reachOf(principal, projectId, places, kind);
    const rows = await this.repository.list(tx, projectId, reach, { ...filter, kind }, limit + 1);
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
    const { principal, projectId, kind = 'work' } = caller;
    const create = permissionOf('wir:create', kind);
    const raises = principal.partyType === 'contractor' || principal.partyType === 'subcontractor';
    const resource = anywhereResource(principal, projectId, create);
    const canCreate =
      raises && decide({ principal, permission: create, resource }).effect === 'allow';
    if (!canCreate) {
      const none = { disciplines: [], anyDiscipline: false, locations: [], workPackages: [] };
      return { canCreate, ...none };
    }
    const appointed = await this.repository.appointedDisciplines(tx, projectId);
    const nodes = await projectNodes(tx, projectId);
    const namable = (list: typeof nodes.locations) => list.filter((one) => one.isNamable);
    const offered = raisableDisciplines(principal, projectId, appointed, kind);
    // Only places the caller may raise at, each with the trades it takes where not every one does.
    const locations = namable(nodes.locations).flatMap(({ node, path }) => {
      const only = disciplinesAt(principal, projectId, path, offered.disciplines, kind);
      if (only === undefined) return [node];
      return only.length > 0 ? [{ ...node, only }] : [];
    });
    const materials =
      kind === 'material'
        ? offeredMaterials(
            principal,
            projectId,
            await this.repository.approvedMaterials(tx, projectId),
          )?.slice(0, INSPECTION_LIMITS.choices)
        : undefined;
    return {
      canCreate,
      ...(materials === undefined ? {} : { materialSubmittals: materials }),
      ...offered,
      locations: locations.slice(0, INSPECTION_LIMITS.choices),
      workPackages: namable(nodes.workPackages)
        .slice(0, INSPECTION_LIMITS.choices)
        .map((one) => one.node),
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
    // The delivery is fixed once sent, so a redraft shows a reader nothing new.
    const material =
      request.kind === 'material' && readsDetail
        ? await this.delivery(tx, principal, caller.projectId, request.id)
        : null;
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
            now: this.clock.now(),
            may: allows,
          })
        : [],
      noItpReason: readsDetail ? (sent ? sent.sentNoItpReason : request.noItpReason) : null,
      notes: readsAttempt ? attempt.notes : null,
      // Said about the request, not the attempt: whoever received it learns why it ended, also
      // when the draft it was cancelled on was never sent. The client reads the status only.
      cancelReason: readsDetail ? request.cancelReason : null,
      attemptId: attempt.id,
      lang: (sent ?? attempt).lang as InspectionDetail['lang'],
      result: attempt.result as InspectionDetail['result'],
      decisions: attempts.flatMap((one) => decisionOf(one, agreed.get(one.id))),
      isInvolved,
      isStatusOnly: !readsDetail,
      ...(material === null ? {} : { material }),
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
      openStep: openStep && { ...openStep, outcomes: outcomesFor(status) },
    };
  }
}
