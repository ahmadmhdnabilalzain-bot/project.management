/**
 * The register as a caller sees it. The state of each item is computed here from stored facts by
 * the one domain function, every time: no stored copy of a state exists to go stale.
 */
import type {
  AuthorityDocument,
  AuthorityGate,
  AuthorityGateResult,
  AuthorityRequirement,
  ListAuthorityRequirementsQuery,
} from '@pm/contracts';
import { AUTHORITY_GATES } from '@pm/contracts';
import type { Clock } from '../../../platform/events/clock.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { type VisitEvidence, visitEvidence } from '../inspections/inspection-evidence.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { evaluateGate } from '../domain/gate.js';
import { governingDocument } from '../domain/governing-document.js';
import { computeState, countsAsMet, type RequirementState } from '../domain/requirement-state.js';
import {
  isHostOfficer,
  isResponsibleParty,
  mayAcceptFile,
  mayAcceptReport,
  mayAnswer,
  mayFile,
  speaksFor,
  type Caller,
} from './authority.access.js';
import { requirementNotFound } from './authority.errors.js';
import type {
  AuthorityRegisterRepository,
  CurrentDocument,
  RequirementRow,
} from './authority-register.repository.js';

/** The open waiver step of a workflow instance, if this person may decide it. */
export type OpenStepOf = (
  tx: TenantTransaction,
  instanceId: string,
  organisationId: string,
  userId: string,
) => Promise<{ readonly stepId: string; readonly rowVersion: number } | null>;

/** One requirement with everything its state is judged from. */
export interface Judged {
  readonly awaiting: VisitEvidence['awaiting'];
  readonly row: RequirementRow;
  /** The one filed last: what is accepted, and what a correction corrects. */
  readonly current: CurrentDocument | null;
  /** The one that counts as evidence; an older one while the newest is unchecked. */
  readonly inForce: CurrentDocument | null;
  readonly state: RequirementState;
}

const fileStateOf = (status: string): AuthorityDocument['fileState'] => {
  if (status === 'clean') return 'clean';
  return status === 'quarantined' ? 'checking' : 'refused';
};

export const toDocument = ({ document: row, fileStatus }: CurrentDocument): AuthorityDocument => ({
  id: row.id,
  referenceNo: row.referenceNo,
  issueDate: row.issueDate,
  expiryDate: row.expiryDate,
  noExpiryReason: row.noExpiryReason,
  uploadedByOrgId: row.uploadedByOrgId,
  attachmentId: row.attachmentId,
  status: row.status as AuthorityDocument['status'],
  fileState: fileStateOf(fileStatus),
  supersedesDocumentId: row.supersedesDocumentId,
  correctionReason: row.correctionReason,
  acceptedAt: row.acceptedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

export const isWaiverPending = (row: RequirementRow): boolean =>
  row.decision === 'open' && row.waiverRequestedBy !== null;

export class AuthorityRegisterReads {
  constructor(
    private readonly repository: AuthorityRegisterRepository,
    private readonly openStepOf: OpenStepOf,
    private readonly clock: Clock,
  ) {}

  /** Every item of the project with its state, in the order of its number. */
  async judged(
    tx: TenantTransaction,
    projectId: string,
    filter: ListAuthorityRequirementsQuery = {},
  ): Promise<Judged[]> {
    const { state, ...stored } = filter;
    const rows = await this.repository.list(tx, projectId, stored);
    const filed = Map.groupBy(
      await this.repository.documents(tx, projectId),
      (one) => one.document.requirementId,
    );
    const today = dubaiDateOf(this.clock.now());
    const visits = await visitEvidence(tx, projectId);
    const judged = rows.map((row) =>
      judge(row, filed.get(row.id) ?? [], today, visits.get(row.id)),
    );
    return state === undefined ? judged : judged.filter((item) => item.state === state);
  }

  async list(
    tx: TenantTransaction,
    caller: Caller,
    filter: ListAuthorityRequirementsQuery,
  ): Promise<AuthorityRequirement[]> {
    const judged = await this.judged(tx, caller.projectId, filter);
    // What waits for the host to name its obtainer comes first; otherwise the order of the numbers.
    const unassigned = (item: Judged): boolean =>
      item.row.obtainedByOrgId === null && !countsAsMet(item.state);
    return this.views(tx, caller, [
      ...judged.filter(unassigned),
      ...judged.filter((item) => !unassigned(item)),
    ]);
  }

  async detail(tx: TenantTransaction, caller: Caller, id: string): Promise<AuthorityRequirement> {
    const row = await this.repository.find(tx, caller.projectId, id);
    if (row === null) throw requirementNotFound();
    const filed = await this.repository.documents(tx, caller.projectId, id);
    const visits = await visitEvidence(tx, caller.projectId);
    const today = dubaiDateOf(this.clock.now());
    const judged = judge(row, filed, today, visits.get(id));
    const [view] = await this.views(tx, caller, [judged]);
    if (view === undefined) throw requirementNotFound();
    return view;
  }

  async documents(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<AuthorityDocument[]> {
    if ((await this.repository.find(tx, projectId, id)) === null) throw requirementNotFound();
    return (await this.repository.documents(tx, projectId, id)).map(toDocument);
  }

  async gate(
    tx: TenantTransaction,
    projectId: string,
    gate: AuthorityGate,
  ): Promise<AuthorityGateResult> {
    return gateOf(gate, await this.judged(tx, projectId));
  }

  async gates(tx: TenantTransaction, projectId: string): Promise<AuthorityGateResult[]> {
    const judged = await this.judged(tx, projectId);
    return AUTHORITY_GATES.map((gate) => gateOf(gate, judged));
  }

  private async views(
    tx: TenantTransaction,
    caller: Caller,
    items: readonly Judged[],
  ): Promise<AuthorityRequirement[]> {
    const names = await this.repository.companyNames(
      tx,
      items.flatMap(({ row }) => (row.obtainedByOrgId === null ? [] : [row.obtainedByOrgId])),
    );
    const views: AuthorityRequirement[] = [];
    for (const item of items) {
      views.push(
        toView(item, {
          caller,
          names,
          waiverStep: await this.waiverStep(tx, caller, item.row),
        }),
      );
    }
    return views;
  }

  private waiverStep(tx: TenantTransaction, { principal }: Caller, row: RequirementRow) {
    return isWaiverPending(row) && row.waiverInstanceId !== null
      ? this.openStepOf(tx, row.waiverInstanceId, principal.orgId, principal.userId)
      : Promise.resolve(null);
  }
}

function judge(
  row: RequirementRow,
  filed: readonly CurrentDocument[],
  today: string,
  visits: VisitEvidence | undefined,
): Judged {
  const { inForce, governing } = governingDocument(
    filed.map((one) => ({
      one,
      file: fileStateOf(one.fileStatus),
      accepted: one.document.acceptedAt !== null,
      expiresOn: one.document.expiryDate,
    })),
    row.needsAcceptance,
    today,
  );
  const state = computeState(
    {
      // The CHECK constraints keep these columns inside their lists.
      decision: row.decision as 'open' | 'waived' | 'withdrawn',
      applicability: row.applicability as 'applies' | 'not_applicable' | 'unanswered',
      needsAcceptance: row.needsAcceptance,
      reapprovalOpen: false,
      inspection: visits?.outcome ?? null,
      document:
        governing === null
          ? null
          : {
              expiresOn: governing.expiresOn,
              accepted: governing.accepted,
              ready: governing.file === 'clean',
            },
    },
    today,
  );
  const current = filed.find((one) => one.document.status === 'current') ?? null;
  const awaiting = visits?.awaiting ?? [];
  return { row, current, inForce: inForce?.one ?? null, state, awaiting };
}

interface ViewContext {
  readonly caller: Caller;
  readonly names: ReadonlyMap<string, string>;
  readonly waiverStep: AuthorityRequirement['waiverStep'];
}

/** A report of a passed visit comes first; without one, the current document. */
function mayAcceptEvidence(
  caller: Caller,
  current: CurrentDocument | null,
  awaiting: VisitEvidence['awaiting'],
): boolean {
  if (awaiting.length > 0) return awaiting.some((report) => mayAcceptReport(caller, report));
  return (
    current !== null &&
    current.document.acceptedAt === null &&
    mayAcceptFile(caller, {
      uploadedByUserId: current.document.uploadedByUserId,
      fileSuppliedByUserId: current.fileSuppliedByUserId,
      fileStatus: current.fileStatus,
    })
  );
}

/** What the screen may offer. The commands check the same rules again for themselves. */
function allowed(
  { row, current, state, awaiting }: Judged,
  caller: Caller,
): AuthorityRequirement['may'] {
  const open = row.decision === 'open';
  const speaks = speaksFor(caller, row.obtainedByOrgId);
  return {
    upload:
      open &&
      row.evidenceKind !== 'inspection' &&
      isResponsibleParty(caller, row.obtainedByOrgId) &&
      mayFile(caller),
    accept: open && row.needsAcceptance && mayAcceptEvidence(caller, current, awaiting),
    // Offered when some answer would change something.
    answerApplicability:
      open &&
      (row.applicability === 'unanswered'
        ? speaks
        : row.ruleStatus !== 'required' &&
          mayAnswer(caller, row, row.applicability === 'applies' ? 'not_applicable' : 'applies')),
    assignObtainer: open && isHostOfficer(caller),
    requestWaiver: open && speaks && !isWaiverPending(row) && !countsAsMet(state),
  };
}

function toView(item: Judged, { caller, names, waiverStep }: ViewContext): AuthorityRequirement {
  const { row, current, inForce, state } = item;
  return {
    id: row.id,
    ref: row.ref,
    requirementKey: row.requirementKey,
    title: { en: row.titleEn, ar: row.titleAr },
    authorityKey: row.authorityKey,
    kind: row.kind as AuthorityRequirement['kind'],
    evidenceKind: row.evidenceKind as AuthorityRequirement['evidenceKind'],
    stage: row.stage as AuthorityRequirement['stage'],
    gate: row.gateKey as AuthorityRequirement['gate'],
    ruleStatus: row.ruleStatus as AuthorityRequirement['ruleStatus'],
    state,
    applicability: row.applicability as AuthorityRequirement['applicability'],
    applicabilityReason: row.applicabilityReason,
    obtainedByPartyType: row.obtainedByPartyType,
    obtainedByOrgId: row.obtainedByOrgId,
    obtainedByOrgName:
      row.obtainedByOrgId === null ? null : (names.get(row.obtainedByOrgId) ?? null),
    waiverPending: isWaiverPending(row),
    waiverReason: row.waiverReason,
    waiverStep,
    referenceRequired: row.referenceRequired,
    needsAcceptance: row.needsAcceptance,
    validityMonths: row.validityMonths,
    dependsOn: row.dependsOnKeys,
    source:
      row.sourceTitle === null || row.sourceUrl === null
        ? null
        : { title: row.sourceTitle, link: row.sourceUrl, verified: row.sourceVerified },
    currentDocument: current === null ? null : toDocument(current),
    documentInForce: inForce === null ? null : toDocument(inForce),
    may: allowed(item, caller),
    rowVersion: row.rowVersion,
  };
}

function gateOf(gate: AuthorityGate, judged: readonly Judged[]): AuthorityGateResult {
  const items = judged.filter(({ row }) => row.gateKey === gate);
  return {
    gate,
    ...evaluateGate(
      items.map(({ row, state }) => ({
        requirementKey: row.requirementKey,
        state,
        informational: row.ruleStatus === 'informational',
        assigned: row.obtainedByOrgId !== null,
        verified: row.sourceVerified,
      })),
    ),
    items: items.map(({ row, state }) => ({
      requirementId: row.id,
      requirementKey: row.requirementKey,
      title: { en: row.titleEn, ar: row.titleAr },
      state,
      informational: row.ruleStatus === 'informational',
      obtainedByOrgId: row.obtainedByOrgId,
    })),
  };
}
