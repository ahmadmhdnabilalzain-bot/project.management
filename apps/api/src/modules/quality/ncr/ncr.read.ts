/** What a caller is shown of a report: all of it, or nothing (`404`). */
import type { NcrDetail, NcrList, NcrSummary } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { OpenStepOf } from '../../platform/workflow/index.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import { ncrReachOf, seesNcr } from './ncr.access.js';
import { ncrNotFound } from './ncr.errors.js';
import type { NcrFilter, NcrRepository, ResponseRow, StoredNcr } from './ncr.repository.js';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

function summaryOf(ncr: StoredNcr): NcrSummary {
  return {
    id: ncr.id,
    ref: ncr.ref,
    status: ncr.status as NcrSummary['status'],
    severity: ncr.severity as NcrSummary['severity'],
    category: ncr.category,
    disciplineCode: ncr.disciplineCode,
    locationNodeId: ncr.locationNodeId,
    responsibleOrgId: ncr.responsibleOrgId,
    issuerOrgId: ncr.issuerOrgId,
    causesDelay: ncr.causesDelay,
    delayDaysEstimate: ncr.delayDaysEstimate,
    costState: ncr.costState as NcrSummary['costState'],
    hasCost: ncr.hasCost,
    dueAt: iso(ncr.dueAt),
    rowVersion: ncr.rowVersion,
  };
}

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
    private readonly places: Pick<InspectionRepository, 'places'>,
    private readonly openStepOf: OpenStepOf,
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
    const reach = ncrReachOf(principal, projectId, await this.places.places(tx, projectId));
    const rows = await this.repository.list(tx, projectId, reach, filter, limit + 1);
    const shown = rows.slice(0, limit);
    const next = rows.length > limit ? (shown.at(-1)?.position ?? null) : null;
    return { items: shown.map(summaryOf), next };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<NcrDetail> {
    const ncr = await this.visible(tx, caller, id);
    const { principal } = caller;
    const openStep =
      ncr.workflowInstanceId === null
        ? null
        : await this.openStepOf(tx, ncr.workflowInstanceId, principal.orgId, principal.userId);
    return {
      ...summaryOf(ncr),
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
