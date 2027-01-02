import { randomUUID } from 'node:crypto';
import type { PartyType } from '@pm/contracts';
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import {
  contract,
  contractParty,
  participants,
  projectEarlyWorks,
  projects,
  tenderParty,
  tenders,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Tender, TenderSettings } from './tendering.model.js';

export type NewTenderRow = Omit<typeof tenders.$inferInsert, 'id'>;
/** How the project's row is held while a write is judged: `update` by a caller that moves it. */
export type StageLock = 'share' | 'update';
export type TenderRowChange = Partial<
  Pick<
    NewTenderRow,
    'titleEn' | 'titleAr' | 'scopeLabel' | 'status' | 'ref' | 'issuedAt' | keyof TenderSettings
  >
> &
  Pick<NewTenderRow, 'updatedBy' | 'updatedAt'>;

export interface TenderPosition {
  readonly createdAt: Date;
  readonly id: string;
}

const columns = {
  id: tenders.id,
  projectId: tenders.projectId,
  kind: tenders.kind,
  parentContractId: tenders.parentContractId,
  titleEn: tenders.titleEn,
  titleAr: tenders.titleAr,
  scopeLabel: tenders.scopeLabel,
  status: tenders.status,
  ref: tenders.ref,
  issuedAt: tenders.issuedAt,
  envelopeMode: tenders.envelopeMode,
  evaluationMethod: tenders.evaluationMethod,
  weightTechnicalPct: tenders.weightTechnicalPct,
  weightCommercialPct: tenders.weightCommercialPct,
  clarificationDeadline: tenders.clarificationDeadline,
  bidDeadline: tenders.bidDeadline,
  bidValidityDays: tenders.bidValidityDays,
  bidSecurityRequired: tenders.bidSecurityRequired,
  bidSecurityPct: tenders.bidSecurityPct,
  bidSecurityValidityDays: tenders.bidSecurityValidityDays,
  minBidders: tenders.minBidders,
  acknowledgementRequired: tenders.acknowledgementRequired,
  contractForm: tenders.contractForm,
  createdAt: tenders.createdAt,
  updatedAt: tenders.updatedAt,
  rowVersion: tenders.rowVersion,
};

/**
 * The only code that reads or writes `tenders`. Which tenders a caller sees is decided by the
 * database (`tender_membership`), so no read here adds a permission filter of its own.
 */
export class TenderRepository {
  async findById(tx: TenantTransaction, projectId: string, id: string): Promise<Tender | null> {
    const [row] = await tx
      .select(columns)
      .from(tenders)
      .where(and(eq(tenders.projectId, projectId), eq(tenders.id, id)));
    return (row as Tender | undefined) ?? null;
  }

  /**
   * One more row than asked, so that the caller knows whether another page follows.
   *
   * It starts from the caller's own memberships and reaches the headers by their ids. Row
   * security alone would give the same rows, but by reading every tender of the project and
   * asking about each, so the time of an answer would tell how many others there are.
   */
  async list(
    tx: TenantTransaction,
    { projectId, participantId }: { projectId: string; participantId: string },
    { after, limit }: { after?: TenderPosition | undefined; limit: number },
  ): Promise<readonly Tender[]> {
    const own = tx
      .select({ id: tenderParty.tenderId })
      .from(tenderParty)
      .where(eq(tenderParty.participantId, participantId));
    const rows = await tx
      .select(columns)
      .from(tenders)
      .where(
        and(
          eq(tenders.projectId, projectId),
          // An array made once, not a join: the planner cannot then start from `tenders`.
          sql`${tenders.id} = any(array(${own}))`,
          after === undefined
            ? undefined
            : or(
                gt(tenders.createdAt, after.createdAt),
                and(eq(tenders.createdAt, after.createdAt), gt(tenders.id, after.id)),
              ),
        ),
      )
      .orderBy(asc(tenders.createdAt), asc(tenders.id))
      .limit(limit + 1);
    return rows as Tender[];
  }

  /**
   * No `RETURNING`: the membership that makes the row readable is written by a trigger of this
   * statement, so the row is read back afterwards.
   */
  async insert(tx: TenantTransaction, row: NewTenderRow): Promise<string> {
    const id = randomUUID();
    await tx.insert(tenders).values({ ...row, id });
    return id;
  }

  async update(
    tx: TenantTransaction,
    id: string,
    expectedRowVersion: number,
    change: TenderRowChange,
  ): Promise<void> {
    const changed = await tx
      .update(tenders)
      .set(change)
      .where(and(eq(tenders.id, id), eq(tenders.rowVersion, expectedRowVersion)))
      .returning({ id: tenders.id });
    if (changed.length === 0) {
      const [current] = await tx
        .select({ rowVersion: tenders.rowVersion })
        .from(tenders)
        .where(eq(tenders.id, id));
      throw new StaleVersionError(expectedRowVersion, current?.rowVersion ?? expectedRowVersion);
    }
  }

  /** Moves a draft's version on and locks its row; `false` when it is no longer a draft. */
  async touchDraft(
    tx: TenantTransaction,
    id: string,
    by: { updatedBy: string; updatedAt: Date },
  ): Promise<boolean> {
    const changed = await tx
      .update(tenders)
      .set({ ...by, rowVersion: sql`${tenders.rowVersion} + 1` })
      .where(and(eq(tenders.id, id), eq(tenders.status, 'draft')))
      .returning({ id: tenders.id });
    return changed.length > 0;
  }

  /** Whether the participant is an active company of this party type, with a login. */
  async isActiveParty(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
    partyType: PartyType,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.id, participantId),
          eq(participants.partyType, partyType),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /** Whether the contract is a main contract on which the participant is the contractor. */
  async isOwnMainContract(
    tx: TenantTransaction,
    projectId: string,
    contractId: string,
    participantId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: contract.id })
      .from(contract)
      .innerJoin(
        contractParty,
        and(
          eq(contractParty.tenantId, contract.tenantId),
          eq(contractParty.contractId, contract.id),
          eq(contractParty.role, 'contractor'),
        ),
      )
      .where(
        and(
          eq(contract.projectId, projectId),
          eq(contract.id, contractId),
          eq(contract.kind, 'main'),
          eq(contractParty.participantId, participantId),
        ),
      );
    return rows.length > 0;
  }

  /** Holds the tender's row until the transaction ends, so that no write crosses an issue. */
  async lock(tx: TenantTransaction, tenderId: string): Promise<void> {
    await tx.select({ id: tenders.id }).from(tenders).where(eq(tenders.id, tenderId)).for('update');
  }

  /** The project's stage, locked so that no stage move overtakes the write. */
  async stage(tx: TenantTransaction, projectId: string, lock: StageLock = 'share') {
    const [project] = await tx
      .select({ stage: projects.stage })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for(lock);
    if (project === undefined) return null;
    const marks = await tx
      .select({ projectId: projectEarlyWorks.projectId })
      .from(projectEarlyWorks)
      .where(eq(projectEarlyWorks.projectId, projectId));
    return { stage: project.stage, earlyWorks: marks.length > 0 };
  }
}
