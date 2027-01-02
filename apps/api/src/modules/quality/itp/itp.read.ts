/** What a caller is shown of a plan: all of it, or nothing (`404`). */
import type { ItpDetail, ItpList, ItpSummary } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { Caller, OpenStepOf } from '../inspections/inspection.read.js';
import { itpSideOf, mayReadTrade, seesItp } from './itp.access.js';
import type { ItpReceipt } from './itp.commands.js';
import { itpNotFound } from './itp.errors.js';
import type { ItpFilter, ItpRepository, ItpRow } from './itp.repository.js';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

const summaryOf = (plan: ItpRow): ItpSummary => ({
  id: plan.id,
  ref: plan.ref,
  status: plan.status as ItpSummary['status'],
  title: plan.title,
  disciplineCode: plan.disciplineCode,
  wbsNodeId: plan.wbsNodeId,
  ownerOrgId: plan.ownerOrgId,
  rowVersion: plan.rowVersion,
});

export class ItpReads {
  constructor(
    private readonly repository: ItpRepository,
    private readonly openStepOf: OpenStepOf,
  ) {}

  /** A plan the caller may see; else `404`. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    id: string,
    options: { readonly lock?: 'update' | 'share' } = {},
  ): Promise<ItpRow> {
    const plan = await this.repository.find(tx, id, options);
    if (plan?.projectId !== projectId || !seesItp(principal, projectId, plan)) throw itpNotFound();
    return plan;
  }

  /** A page of what the caller may see. The query holds the filter: hidden rows are not read. */
  async list(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    filter: ItpFilter,
    limit: number,
  ): Promise<{ items: ItpList['items']; next: InstantPosition | null }> {
    const codes = await this.repository.disciplines(tx, projectId);
    const disciplines = codes.filter((disciplineCode) =>
      mayReadTrade(principal, projectId, {
        ownerOrgId: principal.orgId,
        disciplineCode,
        createdBy: principal.userId,
      }),
    );
    const reach = { ...itpSideOf(principal), disciplines };
    const rows = await this.repository.list(tx, projectId, reach, filter, limit + 1);
    const shown = rows.slice(0, limit);
    const next = rows.length > limit ? (shown.at(-1)?.position ?? null) : null;
    return { items: shown.map(summaryOf), next };
  }

  async receipt(tx: TenantTransaction, caller: Caller, id: string): Promise<ItpReceipt> {
    const { rowVersion } = await this.visible(tx, caller, id);
    return { id, rowVersion };
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<ItpDetail> {
    // Shared lock: the plan and its points are read as one write left them.
    const plan = await this.visible(tx, caller, id, { lock: 'share' });
    const { principal } = caller;
    const openStep =
      plan.workflowInstanceId === null
        ? null
        : await this.openStepOf(tx, plan.workflowInstanceId, principal.orgId, principal.userId);
    return {
      ...summaryOf(plan),
      specClause: plan.specClause,
      lang: plan.lang as ItpDetail['lang'],
      points: (await this.repository.points(tx, id)).map((point) => ({
        id: point.id,
        stepNo: point.stepNo,
        pointType: point.pointType as ItpDetail['points'][number]['pointType'],
        title: point.title,
        criteria: point.criteria,
        noticeHours: point.noticeHours,
        checklist: [...point.checklist],
      })),
      submittedAt: iso(plan.submittedAt),
      approvedAt: iso(plan.approvedAt),
      activatedAt: iso(plan.activatedAt),
      closedAt: iso(plan.closedAt),
      returnReason: plan.returnReason,
      openStep,
    };
  }
}
