/** What a caller is shown of a report: all of it, or nothing (`404`). */
import type { NcrDetail, NcrList } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { Caller, OpenStepOf } from '../inspections/inspection.read.js';
import { ncrReachOf, seesNcr } from './ncr.access.js';
import { ncrNotFound } from './ncr.errors.js';
import { naming, type NcrViews, type ViewInspections } from './ncr.view.js';
import type { NcrFilter, NcrRepository, ResponseRow, StoredNcr } from './ncr.repository.js';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

function roundOf(response: ResponseRow): NcrDetail['responses'][number] {
  return {
    cycleNo: response.cycleNo,
    capaRef: response.capaRef,
    rootCauseCategory:
      response.rootCauseCategory as NcrDetail['responses'][number]['rootCauseCategory'],
    rootCauseNarrative: response.rootCauseNarrative,
    proposedDisposition:
      response.proposedDisposition as NcrDetail['responses'][number]['proposedDisposition'],
    correctiveAction: response.correctiveAction,
    preventiveAction: response.preventiveAction,
    actionDueOn: response.actionDueOn,
    lang: response.lang as NcrDetail['lang'],
    submittedAt: response.submittedAt.toISOString(),
    decision: response.decision as NcrDetail['responses'][number]['decision'],
    decidedAt: iso(response.decidedAt),
    decisionComment: response.decisionComment,
  };
}

export class NcrReads {
  constructor(
    private readonly repository: NcrRepository,
    private readonly inspections: ViewInspections,
    private readonly openStepOf: OpenStepOf,
    private readonly views: NcrViews,
  ) {}

  /** A report the caller may see; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredNcr> {
    const ncr = await this.repository.find(tx, id, options);
    if (ncr?.projectId !== projectId || !seesNcr(principal, projectId, ncr)) throw ncrNotFound();
    return ncr;
  }

  /** A page of what the caller may see. The query holds the filter: hidden rows are not read. */
  async list(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    filter: NcrFilter,
    limit: number,
  ): Promise<{ items: NcrList['items']; next: InstantPosition | null }> {
    const reach = ncrReachOf(principal, projectId, await this.inspections.places(tx, projectId));
    const rows = await this.repository.list(tx, projectId, reach, filter, limit + 1);
    const shown = rows.slice(0, limit);
    const next = rows.length > limit ? (shown.at(-1)?.position ?? null) : null;
    const { of } = await naming(tx, projectId, shown);
    return { items: shown.map(of), next };
  }

  /** `participantId`: the caller's seat, without which no cost decision is offered. */
  async detail(
    tx: TenantTransaction,
    caller: Caller,
    id: string,
    participantId?: string,
  ): Promise<NcrDetail> {
    const ncr = await this.visible(tx, caller, id);
    const { principal } = caller;
    const openStep =
      ncr.workflowInstanceId === null
        ? null
        : await this.openStepOf(tx, ncr.workflowInstanceId, principal.orgId, principal.userId);
    const { projectId } = caller;
    const { of, namesOf } = await naming(tx, projectId, [ncr]);
    const actions = this.views.actions(principal, projectId, ncr);
    const costActions =
      participantId === undefined
        ? []
        : await this.views.costActions(tx, caller, ncr, participantId);
    return {
      ...of(ncr),
      ...namesOf(ncr),
      sourceRef: await this.views.inspectionRef(tx, caller, ncr.sourceRequestId),
      reinspectionRef: await this.views.inspectionRef(tx, caller, ncr.reinspectionRequestId),
      reinspectionOptions: actions.includes('reinspection')
        ? await this.views.reinspectionOptions(tx, caller, ncr)
        : [],
      actions: [...actions, ...costActions],
      sourceKind: ncr.sourceKind as NcrDetail['sourceKind'],
      sourceRequestId: ncr.sourceRequestId,
      description: ncr.description,
      lang: ncr.lang as NcrDetail['lang'],
      wbsNodeId: ncr.wbsNodeId,
      affectedWbsNodeId: ncr.affectedWbsNodeId,
      affectedLocationNodeId: ncr.affectedLocationNodeId,
      respondingOrgId: ncr.respondingOrgId,
      disposition: ncr.disposition as NcrDetail['disposition'],
      issuedAt: iso(ncr.issuedAt),
      voidReason: ncr.voidReason,
      responses: (await this.repository.responses(tx, ncr.id)).map(roundOf),
      rectifiedAt: iso(ncr.rectifiedAt),
      rectificationNote: ncr.rectificationNote,
      reinspectionRequestId: ncr.reinspectionRequestId,
      closedAt: iso(ncr.closedAt),
      effectivenessCheckedAt: iso(ncr.effectivenessCheckedAt),
      effectivenessNote: ncr.effectivenessNote,
      noContractBasis: ncr.noContractBasis as NcrDetail['noContractBasis'],
      noContractReason: ncr.noContractReason,
      costDecidedAt: iso(ncr.costDecidedAt),
      openStep,
    };
  }
}
