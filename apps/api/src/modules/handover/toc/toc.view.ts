/** A certificate as one caller sees it: what it says, and what they may do to it. */
import type { Toc, TocAction, TocDetail, TocOutstandingItem, TocStatus } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import type { HandoverAccess, HandoverCaller } from '../handover.access.js';
import type { ProjectCompanies } from '../handover.parties.js';
import type { CloseoutDeciders } from '../review/closeout-deciders.js';
import { isConsultantStep, TOC_STEPS } from './toc-chain.js';
import { certifierRemains, mayDate, stillInspects } from './toc-deciders.js';
import { outstandingItems } from './toc-populations.js';
import * as repository from './toc.repository.js';
import type { StoredToc } from './toc.repository.js';

export interface TocViewContext {
  readonly caller: HandoverCaller;
  readonly companies: ProjectCompanies;
  readonly takesOver: (organisationId: string) => boolean;
  readonly access: Pick<HandoverAccess, 'may'>;
  readonly deciders: Pick<CloseoutDeciders, 'of'>;
}

const EDITABLE: readonly string[] = ['draft', 'refused'];
// A refused certificate is back with its requester, wherever in the approval it was returned.
const WITHDRAWABLE: readonly string[] = ['draft', 'requested', 'under_inspection', 'refused'];
const COMPLETION_OPEN: readonly string[] = ['under_inspection', 'recommended'];

export const isEditableToc = (row: StoredToc): boolean => EDITABLE.includes(row.status);
/** A recommended certificate waits for its issuer, unless a company it names can act no more. */
export function isWithdrawableToc(row: StoredToc, companies: ProjectCompanies): boolean {
  if (WITHDRAWABLE.includes(row.status)) return true;
  if (row.status !== 'recommended') return false;
  const { consultantOrgId, issuerOrgId } = row;
  return !(
    consultantOrgId !== null &&
    issuerOrgId !== null &&
    companies.mayReview(consultantOrgId) &&
    companies.mayApproveWaivers(issuerOrgId)
  );
}
/**
 * The requester withdraws its certificate. So does a contractor the main contract names since,
 * when the requester no longer takes over: otherwise nobody could go on.
 */
export const mayWithdrawFor = (
  row: StoredToc,
  organisationId: string,
  takesOver: TocViewContext['takesOver'],
): boolean =>
  organisationId === row.requesterOrgId ||
  (takesOver(organisationId) && !takesOver(row.requesterOrgId));
/** One certificate is under way at a time. */
export const hasStanding = (rows: readonly StoredToc[]): boolean =>
  rows.some((row) => row.status !== 'withdrawn');

/** Whether the caller may draft a certificate now: what the request itself is judged by. */
export const mayDraft = (rows: readonly StoredToc[], context: TocViewContext): boolean =>
  context.access.may(context.caller, 'toc:create') &&
  context.takesOver(context.caller.principal.orgId) &&
  !hasStanding(rows);

export const takesCompletionDate = (row: StoredToc): boolean =>
  COMPLETION_OPEN.includes(row.status);

function actions(row: StoredToc, context: TocViewContext): TocAction[] {
  const { caller, access, takesOver, companies } = context;
  const org = caller.principal.orgId;
  const requester = org === row.requesterOrgId;
  const offered: readonly (readonly [TocAction, boolean])[] = [
    ['edit', requester && isEditableToc(row) && access.may(caller, 'toc:create')],
    [
      'request',
      requester && isEditableToc(row) && takesOver(org) && access.may(caller, 'toc:submit'),
    ],
    [
      'withdraw',
      mayWithdrawFor(row, org, takesOver) &&
        isWithdrawableToc(row, companies) &&
        access.may(caller, 'toc:submit'),
    ],
    [
      'record_completion',
      mayDate(caller.principal, companies, row) &&
        takesCompletionDate(row) &&
        access.may(caller, 'toc:review'),
    ],
  ];
  return offered.filter(([, allowed]) => allowed).map(([action]) => action);
}

export function tocView(row: StoredToc, context: TocViewContext): Toc {
  const named = (id: string | null) => (id === null ? null : context.companies.named(id));
  return {
    id: row.id,
    ref: row.ref,
    status: row.status as TocStatus,
    issuerKind: row.issuerKind as Toc['issuerKind'],
    issuer: named(row.issuerOrgId),
    roundNo: row.roundNo,
    requestedBy: context.companies.named(row.requesterOrgId),
    requestedAt: row.requestedAt?.toISOString() ?? null,
    completionDate: row.completionDate,
    completionCorrectedAt: row.completionCorrectedAt?.toISOString() ?? null,
    conditions: row.conditions,
    certifiedAt: row.certifiedAt?.toISOString() ?? null,
    certifiedBy: named(row.certifiedOrgId),
    rowVersion: row.rowVersion,
    actions: actions(row, context),
  };
}

/** Signed: as it was signed. Otherwise: as the package stands now. */
async function outstanding(
  tx: TenantTransaction,
  row: StoredToc,
  { companies }: TocViewContext,
): Promise<TocOutstandingItem[]> {
  const frozen = row.status === 'certified' || row.status === 'recommended';
  const rows = frozen
    ? (await repository.outstandingOf(tx, row.id, row.roundNo)).map((one) => ({
        recordId: one.recordId,
        ref: one.recordRef,
        status: one.statusAtSnapshot,
        ownerOrgId: one.ownerOrgId,
      }))
    : (await outstandingItems(tx)).map((item) => ({
        recordId: item.id,
        ref: item.ref,
        status: item.status,
        ownerOrgId: item.ownerOrgId,
      }));
  return rows.map(({ ownerOrgId, status, ...one }) => ({
    ...one,
    status: status as TocOutstandingItem['status'],
    owner: companies.named(ownerOrgId),
  }));
}

/** The step of the current approval that the caller may decide now. */
async function openStep(
  tx: TenantTransaction,
  engine: Pick<WorkflowEngineService, 'get'>,
  row: StoredToc,
  { caller, companies, deciders }: TocViewContext,
): Promise<TocDetail['step']> {
  if (row.reviewInstanceId === null) return null;
  const { state } = await engine.get(tx, row.reviewInstanceId);
  // The engine keeps every candidate and refuses at the decision; offer nothing it would refuse:
  // who recommended, in this round or an earlier one, does not certify.
  const recommenders = new Set(
    state.decisions
      .filter((one) => one.stepKey === TOC_STEPS.recommend)
      .flatMap((one) => one.actorId ?? []),
  );
  const recommended = recommenders.has(caller.principal.userId);
  const issues: readonly string[] = [TOC_STEPS.issueEngineer, TOC_STEPS.issueEmployer];
  const step = state.steps.find(
    (one) =>
      one.status === 'open' &&
      !(recommended && issues.includes(one.key)) &&
      one.candidates.some(
        (who) =>
          who.userId === caller.principal.userId && who.organisationId === caller.principal.orgId,
      ),
  );
  if (step === undefined) return null;
  const actor = { companies, userId: caller.principal.userId };
  if (isConsultantStep(step.key) && !(await stillInspects(tx, deciders, row, actor))) return null;
  if (step.key === TOC_STEPS.recommend) {
    const barred = new Set([...recommenders, caller.principal.userId]);
    if (!(await certifierRemains(tx, deciders, row, barred))) return null;
  }
  return { stepId: step.id, stepKey: step.key, rowVersion: step.rowVersion };
}

export async function tocDetail(
  tx: TenantTransaction,
  engine: Pick<WorkflowEngineService, 'get'>,
  row: StoredToc,
  context: TocViewContext,
): Promise<TocDetail> {
  return {
    ...tocView(row, context),
    outstanding: await outstanding(tx, row, context),
    step: await openStep(tx, engine, row, context),
  };
}
