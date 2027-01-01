/** A certificate as one caller sees it: what it says, and what they may do to it. */
import type { Toc, TocAction, TocDetail, TocOutstandingItem, TocStatus } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import type { HandoverAccess, HandoverCaller } from '../handover.access.js';
import type { ProjectCompanies } from '../handover.parties.js';
import { TOC_STEPS } from './toc-chain.js';
import { outstandingItems } from './toc-populations.js';
import * as repository from './toc.repository.js';
import type { StoredToc } from './toc.repository.js';

export interface TocViewContext {
  readonly caller: HandoverCaller;
  readonly companies: ProjectCompanies;
  readonly takesOver: (organisationId: string) => boolean;
  readonly access: Pick<HandoverAccess, 'may'>;
}

const EDITABLE: readonly string[] = ['draft', 'refused'];
const WITHDRAWABLE: readonly string[] = ['draft', 'requested'];
const COMPLETION_OPEN: readonly string[] = ['under_inspection', 'recommended'];

export const isEditableToc = (row: StoredToc): boolean => EDITABLE.includes(row.status);
export const isWithdrawableToc = (row: StoredToc): boolean => WITHDRAWABLE.includes(row.status);
export const takesCompletionDate = (row: StoredToc): boolean =>
  COMPLETION_OPEN.includes(row.status);

function actions(row: StoredToc, { caller, access, takesOver }: TocViewContext): TocAction[] {
  const org = caller.principal.orgId;
  const requester = org === row.requesterOrgId;
  const offered: readonly (readonly [TocAction, boolean])[] = [
    ['edit', requester && isEditableToc(row) && access.may(caller, 'toc:create')],
    [
      'request',
      requester && isEditableToc(row) && takesOver(org) && access.may(caller, 'toc:submit'),
    ],
    ['withdraw', requester && isWithdrawableToc(row) && access.may(caller, 'toc:submit')],
    [
      'record_completion',
      org === row.consultantOrgId && takesCompletionDate(row) && access.may(caller, 'toc:review'),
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
  { caller }: TocViewContext,
): Promise<TocDetail['step']> {
  if (row.reviewInstanceId === null) return null;
  const { state } = await engine.get(tx, row.reviewInstanceId);
  // The engine keeps every candidate and refuses at the decision; offer nothing it would refuse.
  const recommended = state.decisions.some(
    (one) => one.stepKey === TOC_STEPS.recommend && one.actorId === caller.principal.userId,
  );
  const step = state.steps.find(
    (one) =>
      one.status === 'open' &&
      !(recommended && one.key !== TOC_STEPS.recommend) &&
      one.candidates.some(
        (who) =>
          who.userId === caller.principal.userId && who.organisationId === caller.principal.orgId,
      ),
  );
  return step ? { stepId: step.id, stepKey: step.key, rowVersion: step.rowVersion } : null;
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
