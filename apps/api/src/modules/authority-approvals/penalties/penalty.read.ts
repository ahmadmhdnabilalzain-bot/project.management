/** What a member of the project reads about penalties, and what a grantee reads of an amount. */
import type { AuthorityPenalty, AuthorityPenaltyAmount, AuthorityPenaltyList } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { amountParties } from '../domain/penalty-parties.js';
import type { AuthorityVisitRepository, VisitRow } from '../inspections/inspection.repository.js';
import type { Caller } from '../register/authority.access.js';
import { requirementNotFound } from '../register/authority.errors.js';
import { mayRecordAmount, mayRecordPenalty, takesPenalty } from './penalty.access.js';
import type { AuthorityPenaltyRepository, PenaltyRow } from './penalty.repository.js';

export class AuthorityPenaltyReads {
  constructor(
    private readonly penalties: AuthorityPenaltyRepository,
    private readonly visits: AuthorityVisitRepository,
  ) {}

  async list(
    tx: TenantTransaction,
    caller: Caller,
    inspectionId: string,
  ): Promise<AuthorityPenaltyList> {
    const visit = await this.visit(tx, caller.projectId, inspectionId);
    const rows = await this.penalties.ofVisit(tx, caller.projectId, inspectionId);
    return {
      items: await this.views(tx, caller, visit, rows),
      mayCreate: mayRecordPenalty(caller, visit) && takesPenalty(visit),
    };
  }

  async one(tx: TenantTransaction, caller: Caller, id: string): Promise<AuthorityPenalty> {
    const row = await this.penalties.find(tx, caller.projectId, id);
    if (row === null) throw requirementNotFound();
    const visit = await this.visit(tx, caller.projectId, row.inspectionId);
    const [view] = await this.views(tx, caller, visit, [row]);
    if (view === undefined) throw requirementNotFound();
    return view;
  }

  /** "None", "no such penalty" and "not for you" read the same. */
  async amount(
    tx: TenantTransaction,
    caller: Caller,
    penaltyId: string,
  ): Promise<AuthorityPenaltyAmount> {
    const row = await this.penalties.amountOf(tx, caller.projectId, penaltyId);
    if (row === null) throw requirementNotFound();
    const penalty = await this.penalties.find(tx, caller.projectId, penaltyId);
    if (penalty === null) throw requirementNotFound();
    return {
      penaltyId,
      amountMinor: row.amountMinor,
      currency: 'AED',
      receiptNo: row.receiptNo,
      paidOn: row.paidOn,
      rowVersion: penalty.rowVersion,
    };
  }

  private async views(
    tx: TenantTransaction,
    caller: Caller,
    visit: VisitRow,
    rows: readonly PenaltyRow[],
  ): Promise<AuthorityPenalty[]> {
    const parties = await this.penalties.parties(tx, caller.projectId);
    const host = mayRecordPenalty(caller, visit);
    const readable = await this.penalties.readableAmounts(
      tx,
      caller.projectId,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      ref: row.ref,
      inspectionId: row.inspectionId,
      authorityKey: visit.authorityKey,
      // The CHECK constraints keep these columns inside their lists.
      kind: row.kind as AuthorityPenalty['kind'],
      status: row.status as AuthorityPenalty['status'],
      statusReason: row.statusReason,
      issuedOn: row.issuedOn,
      issuedToOrgId: row.issuedToOrgId,
      responsibleOrgId: row.responsibleOrgId,
      cause: row.cause,
      legalBasisText: row.legalBasisText,
      effectFrom: row.effectFrom,
      effectTo: row.effectTo,
      noticeAttachmentId: row.noticeAttachmentId,
      amountRecorded: row.amountRecorded,
      rowVersion: row.rowVersion,
      may: {
        changeStatus: host && row.status !== 'rescinded',
        // An amount on record that they are not shown is not offered for typing over.
        recordAmount:
          (!row.amountRecorded || readable.has(row.id)) &&
          mayRecordAmount(
            caller,
            visit,
            row,
            amountParties(parties, visit.hostOrgId, [row.issuedToOrgId]),
          ),
        readAmount: readable.has(row.id),
      },
    }));
  }

  private async visit(tx: TenantTransaction, projectId: string, id: string): Promise<VisitRow> {
    const visit = await this.visits.find(tx, projectId, id);
    if (visit === null) throw requirementNotFound();
    return visit;
  }
}
