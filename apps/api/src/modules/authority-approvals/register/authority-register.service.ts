/** The commands on one requirement (design §3.1). Each locks the row, checks, writes and audits. */
import type { AuthorityDocumentRequest, AuthorityRequirementPatch } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  type Caller,
  isHostOfficer,
  isResponsibleParty,
  may,
  mayAcceptFile,
  mayAcceptReport,
  mayAnswer,
  mayFile,
} from './authority.access.js';
import {
  dependencyUnmet,
  duplicateReference,
  forbidden,
  notOpen,
  obtainerNotAllowed,
  referenceInvalid,
  requirementNotFound,
  uploaderNotResponsible,
} from './authority.errors.js';
import type { AuthorityWaiverService } from './authority-waiver.service.js';
import type { AuthorityRegisterReads } from './authority-register.read.js';
import type {
  AuthorityRegisterRepository,
  RequirementRow,
} from './authority-register.repository.js';
import {
  acceptReports,
  type AwaitingReport,
  visitEvidence,
} from '../inspections/inspection-evidence.js';
import { countsAsMet } from '../domain/requirement-state.js';

export interface RegisterDependencies {
  readonly repository: AuthorityRegisterRepository;
  readonly reads: Pick<AuthorityRegisterReads, 'judged'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly waivers: Pick<AuthorityWaiverService, 'lapse'>;
  readonly clock: Clock;
}

type ScanState = 'quarantined' | 'clean';

/** A file that may still become evidence. An infected or refused one proves nothing. */
const isUsableFile = (status: string | null): status is ScanState =>
  status === 'quarantined' || status === 'clean';

export class AuthorityRegisterService {
  constructor(private readonly deps: RegisterDependencies) {}

  async patch(
    tx: TenantTransaction,
    caller: Caller,
    change: { readonly id: string; readonly expectedRowVersion: number },
    input: AuthorityRequirementPatch,
  ): Promise<void> {
    const row = await this.held(tx, caller, change.id);
    assertRowVersionMatches(change.expectedRowVersion, row.rowVersion);
    if ('obtainedByOrgId' in input) await this.assign(tx, caller, row, input);
    else await this.answer(tx, caller, row, input);
  }

  /** Records the certificate and makes it the current one. */
  async upload(
    tx: TenantTransaction,
    caller: Caller,
    id: string,
    input: AuthorityDocumentRequest,
  ): Promise<void> {
    const { repository, moneyGuard, clock } = this.deps;
    const { principal, projectId } = caller;
    const row = await this.held(tx, caller, id);
    this.assertMayUpload(caller, row);
    // An inspection item is met by the inspection's own result, never by a file.
    if (row.decision !== 'open' || row.evidenceKind === 'inspection') throw notOpen();
    const today = dubaiDateOf(clock.now());
    if (input.issueDate > today) {
      throw new RequestValidationError([
        { path: 'issueDate', message: 'The issue date cannot lie in the future.' },
      ]);
    }
    moneyGuard.checkAll({
      referenceNo: input.referenceNo,
      noExpiryReason: input.noExpiryReason,
      correctionReason: input.correctionReason,
    });
    const scan = await repository.fileOf(tx, projectId, id, input.attachmentId);
    if (scan === 'infected') {
      throw new RequestValidationError([
        { path: 'attachmentId', message: 'This file failed the virus check. Upload another one.' },
      ]);
    }
    if (!isUsableFile(scan)) throw referenceInvalid('attachmentId');
    await this.assertDependenciesMet(tx, projectId, row);
    const filed = await repository.documents(tx, projectId, id);
    const previous = filed.find((one) => one.document.status === 'current')?.document;
    // A refused file proves nothing, so filing after it replaces no document.
    const replaces = filed.some((one) => isUsableFile(one.fileStatus));
    this.assertMayReplace(caller, row, replaces);
    const again = filed.some((one) => one.document.referenceNo === input.referenceNo);
    if (again && input.correctionReason === undefined) {
      throw new RequestValidationError([
        { path: 'correctionReason', message: 'Say what this filing corrects.' },
      ]);
    }
    await this.assertReferenceFree(tx, projectId, row, input.referenceNo);
    const expired = (day: string | null | undefined): boolean => day != null && day < today;
    const held = (await this.deps.reads.judged(tx, projectId)).find((item) => item.row.id === id);
    const standing = held?.inForce?.document ?? previous;
    if (standing !== undefined && !expired(standing.expiryDate) && expired(input.expiryDate)) {
      throw new RequestValidationError([
        { path: 'expiryDate', message: 'An expired certificate cannot replace a valid one.' },
      ]);
    }
    await this.deps.waivers.lapse(tx, row, principal.userId);
    if (previous !== undefined) await repository.supersede(tx, previous.id);
    const documentId = await this.file(tx, caller, row, input, previous?.id ?? null);
    // The version moves with the file, so nobody accepts a file they have not read.
    await repository.update(tx, id, {}, principal.userId);
    await this.record(tx, principal.userId, 'authority_document.uploaded', id, {
      documentId,
      supersedesDocumentId: previous?.id ?? null,
    });
  }

  async accept(
    tx: TenantTransaction,
    caller: Caller,
    change: { readonly id: string; readonly expectedRowVersion: number },
  ): Promise<void> {
    const { repository, clock } = this.deps;
    const row = await this.held(tx, caller, change.id);
    this.assertMayAccept(caller);
    assertRowVersionMatches(change.expectedRowVersion, row.rowVersion);
    const reports = (await visitEvidence(tx, caller.projectId)).get(row.id)?.awaiting ?? [];
    if (row.decision === 'open' && row.needsAcceptance && reports.length > 0) {
      await this.acceptVisits(tx, caller, row, reports);
      return;
    }
    const held = (await repository.documents(tx, caller.projectId, row.id)).find(
      (one) => one.document.status === 'current',
    );
    const current = held?.document;
    if (row.decision !== 'open' || !row.needsAcceptance || current?.acceptedAt !== null) {
      throw notOpen();
    }
    const file = {
      uploadedByUserId: current.uploadedByUserId,
      fileSuppliedByUserId: held?.fileSuppliedByUserId ?? '',
      fileStatus: held?.fileStatus ?? '',
    };
    if (file.fileStatus !== 'clean') throw notOpen();
    if (!mayAcceptFile(caller, file)) throw forbidden();
    await repository.accept(tx, current.id, caller.principal.userId, clock.now());
    // The row's version moves too, so that a screen that shows the old state is told it is stale.
    await repository.update(tx, row.id, {}, caller.principal.userId);
    await this.record(tx, caller.principal.userId, 'authority_requirement.accepted', row.id, {
      documentId: current.id,
    });
  }

  private async acceptVisits(
    tx: TenantTransaction,
    caller: Caller,
    row: RequirementRow,
    reports: readonly AwaitingReport[],
  ): Promise<void> {
    const visitIds = reports
      .filter((report) => mayAcceptReport(caller, report))
      .map((report) => report.visitId);
    if (visitIds.length === 0) throw forbidden();
    const { userId } = caller.principal;
    await acceptReports(tx, visitIds, userId, this.deps.clock.now());
    await this.deps.repository.update(tx, row.id, {}, userId);
    await this.record(tx, userId, 'authority_requirement.accepted', row.id, { visitIds });
  }

  assertMayUpload(caller: Caller, row?: RequirementRow): void {
    if (!mayFile(caller)) throw forbidden();
    if (row !== undefined && !isResponsibleParty(caller, row.obtainedByOrgId)) {
      throw uploaderNotResponsible();
    }
  }

  /** A main contractor files for others, and replaces only what its own company is to obtain. */
  private assertMayReplace(caller: Caller, row: RequirementRow, replaces: boolean): void {
    const ownToReplace =
      caller.principal.hostTenant === true || row.obtainedByOrgId === caller.principal.orgId;
    if (replaces && !ownToReplace) throw uploaderNotResponsible();
  }

  /** An authority's reference belongs to one item among the documents in force or just filed. */
  private async assertReferenceFree(
    tx: TenantTransaction,
    projectId: string,
    row: RequirementRow,
    referenceNo: string,
  ): Promise<void> {
    const taken = (await this.deps.reads.judged(tx, projectId)).some(
      (item) =>
        item.row.id !== row.id &&
        item.row.authorityKey === row.authorityKey &&
        [item.current, item.inForce].some((one) => one?.document.referenceNo === referenceNo),
    );
    if (taken) throw duplicateReference();
  }

  assertMayAccept(caller: Caller): void {
    if (!may(caller, 'noc:accept')) throw forbidden();
  }

  private async assign(
    tx: TenantTransaction,
    caller: Caller,
    row: RequirementRow,
    input: Extract<AuthorityRequirementPatch, { obtainedByOrgId: string }>,
  ): Promise<void> {
    const { repository, moneyGuard } = this.deps;
    if (!isHostOfficer(caller)) throw forbidden();
    if (row.decision !== 'open') throw notOpen();
    moneyGuard.checkAll({ obtainedByReason: input.obtainedByReason });
    const types = (await repository.activeParticipants(tx, caller.projectId))
      .filter((one) => one.organisationId === input.obtainedByOrgId)
      .map((one) => one.partyType);
    if (types.length === 0) throw referenceInvalid('obtainedByOrgId');
    // A row from before the column carries no list: its default party type is the only one.
    const allowed =
      row.obtainedByAllowed.length > 0 ? row.obtainedByAllowed : [row.obtainedByPartyType];
    if (!types.some((type) => allowed.includes(type))) throw obtainerNotAllowed();
    if (input.obtainedByOrgId !== row.obtainedByOrgId) {
      await this.deps.waivers.lapse(tx, row, caller.principal.userId);
    }
    await repository.update(
      tx,
      row.id,
      { obtainedByOrgId: input.obtainedByOrgId, obtainedByReason: input.obtainedByReason },
      caller.principal.userId,
    );
    await this.record(
      tx,
      caller.principal.userId,
      'authority_requirement.obtainer_changed',
      row.id,
      {
        from: row.obtainedByOrgId,
        to: input.obtainedByOrgId,
      },
    );
  }

  private async answer(
    tx: TenantTransaction,
    caller: Caller,
    row: RequirementRow,
    input: Extract<AuthorityRequirementPatch, { applicability: string }>,
  ): Promise<void> {
    const { repository, moneyGuard } = this.deps;
    if (!mayAnswer(caller, row, input.applicability)) throw forbidden();
    // What the law requires is dropped only by a waiver, which the developer decides.
    const drops = input.applicability === 'not_applicable' && row.ruleStatus === 'required';
    if (row.decision !== 'open' || drops) throw notOpen();
    moneyGuard.checkAll({ applicabilityReason: input.applicabilityReason });
    if (input.applicability !== row.applicability) {
      await this.deps.waivers.lapse(tx, row, caller.principal.userId);
    }
    await repository.update(
      tx,
      row.id,
      {
        applicability: input.applicability,
        applicabilityReason: input.applicabilityReason ?? null,
        applicabilityBy: caller.principal.userId,
      },
      caller.principal.userId,
    );
    await this.record(
      tx,
      caller.principal.userId,
      'authority_requirement.applicability_answered',
      row.id,
      { from: row.applicability, to: input.applicability },
    );
  }

  private async assertDependenciesMet(
    tx: TenantTransaction,
    projectId: string,
    row: RequirementRow,
  ): Promise<void> {
    if (row.dependsOnKeys.length === 0) return;
    const needed = new Set(row.dependsOnKeys);
    const unmet = (await this.deps.reads.judged(tx, projectId))
      .filter((item) => needed.has(item.row.requirementKey) && !countsAsMet(item.state))
      .map((item) => item.row.ref);
    if (unmet.length > 0) throw dependencyUnmet(unmet);
  }

  private async file(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    row: RequirementRow,
    input: AuthorityDocumentRequest,
    supersedes: string | null,
  ): Promise<string> {
    try {
      return await this.deps.repository.insertDocument(tx, {
        tenantId: row.tenantId,
        projectId,
        requirementId: row.id,
        authorityKey: row.authorityKey,
        referenceNo: input.referenceNo,
        issueDate: input.issueDate,
        expiryDate: input.expiryDate ?? null,
        noExpiryReason: input.noExpiryReason ?? null,
        uploadedByOrgId: principal.orgId,
        uploadedByUserId: principal.userId,
        attachmentId: input.attachmentId,
        supersedesDocumentId: supersedes,
        correctionReason: input.correctionReason ?? null,
      });
    } catch (error) {
      if (isUniqueViolation(error, 'authority_documents_reference_uq')) throw duplicateReference();
      throw error;
    }
  }

  private async held(
    tx: TenantTransaction,
    { projectId }: Caller,
    id: string,
  ): Promise<RequirementRow> {
    const row = await this.deps.repository.find(tx, projectId, id, { lock: true });
    if (row === null) throw requirementNotFound();
    return row;
  }

  private async record(
    tx: TenantTransaction,
    actorId: string,
    action: string,
    recordId: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId,
      action,
      recordType: 'authority_requirement',
      recordId,
      after,
    });
  }
}
