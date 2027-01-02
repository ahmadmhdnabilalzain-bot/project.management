import type { RfiEntryKind, RfiState } from '@pm/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  lt,
  ne,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  contractParty,
  grtAttachments,
  locationNodes,
  organisations,
  participants,
  rfiAnswers,
  rfiEntries,
  rfis,
} from '../../../platform/database/schema/index.js';
import { RFI_ANSWER_RECORD_TYPE, RFI_RECORD_TYPE } from './rfi.schema.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { Rfi, RfiEntry } from './rfi.model.js';

export interface RfiCriteria {
  /** Only these records. */
  readonly ids?: readonly string[] | undefined;
  readonly states?: readonly RfiState[] | undefined;
  /** Open requests due before this day. */
  readonly overdueOn?: string | undefined;
  /** What waits for this company. */
  readonly waitingOn?: string | undefined;
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
}

export type RfiListRow = Rfi & { readonly cursorAt: string };

const owner = alias(organisations, 'rfi_owner');
const addressed = alias(organisations, 'rfi_addressed');
const subcontractor = alias(organisations, 'rfi_subcontractor');

/**
 * Unanswered, and the company asked no longer holds it as the company asked: removing it from the
 * project took that. It may be back, even as a reader, and still has to be asked again. A company
 * that was asked and then received the author's records in a hand-over holds `originator`, which is
 * the one row it may hold on the record: it is still asked.
 */
export const toBeSentAgain = sql<boolean>`(${rfis.state} in ('open', 'clarification_requested')
  and not exists (select 1 from record_party_grant g where g.record_type = 'rfi'
    and g.record_id = ${rfis.id} and g.org_id = ${rfis.addressedOrgId}
    and g.grant_role in ('addressee', 'originator')))`;

const selection = {
  toBeSentAgain,
  row: rfis,
  locationPath: locationNodes.path,
  ownerOrgName: owner.legalNameEn,
  addressedOrgName: addressed.legalNameEn,
  subcontractorOrgName: subcontractor.legalNameEn,
  cursorAt: exactInstant(rfis.createdAt),
};

interface Selected {
  readonly row: typeof rfis.$inferSelect;
  readonly locationPath: string | null;
  readonly ownerOrgName: string;
  readonly addressedOrgName: string;
  readonly subcontractorOrgName: string | null;
  readonly cursorAt: string;
}

const toRfi = ({ row, ...joined }: Selected): RfiListRow => ({ ...(row as Rfi), ...joined });

/** Reads and writes of the two tables. Row security decides what each company gets back. */
export class RfiRepository {
  /** The companies that hold `originator` on a request now (every company of a project reads it). */
  async authorsOf(tx: TenantTransaction, rfiId: string): Promise<string[]> {
    const { rows } = await tx.execute<{ org_id: string }>(
      sql`select org_id from record_party_grant
        where record_type = ${RFI_RECORD_TYPE} and record_id = ${rfiId} and grant_role = 'originator'`,
    );
    return rows.map((row) => row.org_id);
  }

  /**
   * How many requests wait for an answer of a company, one that asked back included. A number only,
   * for the host that removes it.
   */
  async countAwaitingAnswerFrom(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
  ): Promise<number> {
    const [found] = await tx
      .select({ waiting: count() })
      .from(rfis)
      .where(
        and(
          eq(rfis.projectId, projectId),
          eq(rfis.addressedOrgId, orgId),
          inArray(rfis.state, ['open', 'clarification_requested']),
          // One that already went back to its author waits for no answer of this company.
          not(toBeSentAgain),
        ),
      );
    return found?.waiting ?? 0;
  }

  private rows(tx: TenantTransaction) {
    return tx
      .select(selection)
      .from(rfis)
      .innerJoin(owner, eq(owner.id, rfis.ownerOrgId))
      .innerJoin(addressed, eq(addressed.id, rfis.addressedOrgId))
      .leftJoin(subcontractor, eq(subcontractor.id, rfis.subcontractorOrgId))
      .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId));
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Rfi | null> {
    const [row] = await this.rows(tx).where(and(eq(rfis.projectId, projectId), eq(rfis.id, id)));
    return row === undefined ? null : toRfi(row);
  }

  /** The first lock of every command, so that two of them never pass each other. */
  async lock(tx: TenantTransaction, id: string): Promise<void> {
    await tx.select({ id: rfis.id }).from(rfis).where(eq(rfis.id, id)).for('update');
  }

  /** Newest first. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    { ids, states, overdueOn, waitingOn, after, limit }: RfiCriteria,
  ): Promise<readonly RfiListRow[]> {
    const older: SQL | undefined =
      after === undefined
        ? undefined
        : or(
            sql`${rfis.createdAt} < ${after.at}::timestamptz`,
            and(sql`${rfis.createdAt} = ${after.at}::timestamptz`, lt(rfis.id, after.id)),
          );
    const found = await this.rows(tx)
      .where(
        and(
          eq(rfis.projectId, projectId),
          ids && inArray(rfis.id, [...ids]),
          states && inArray(rfis.state, [...states]),
          overdueOn === undefined
            ? undefined
            : and(eq(rfis.state, 'open'), lt(rfis.dueOn, overdueOn)),
          waitingOn === undefined
            ? undefined
            : or(
                and(eq(rfis.state, 'open'), eq(rfis.addressedOrgId, waitingOn)),
                and(
                  inArray(rfis.state, ['clarification_requested', 'answered']),
                  eq(rfis.ownerOrgId, waitingOn),
                ),
                and(toBeSentAgain, eq(rfis.ownerOrgId, waitingOn)),
              ),
          older,
        ),
      )
      .orderBy(desc(rfis.createdAt), desc(rfis.id))
      .limit(limit);
    return found.map(toRfi);
  }

  /** The place this company opened for an answer it has not sent yet. */
  async openAnswerFiles(
    tx: TenantTransaction,
    rfiId: string,
    ownerOrgId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: rfiAnswers.id })
      .from(rfiAnswers)
      .leftJoin(rfiEntries, eq(rfiEntries.id, rfiAnswers.id))
      .where(
        and(
          eq(rfiAnswers.rfiId, rfiId),
          eq(rfiAnswers.ownerOrgId, ownerOrgId),
          isNull(rfiEntries.id),
        ),
      );
    return row?.id;
  }

  async entries(tx: TenantTransaction, rfiId: string): Promise<RfiEntry[]> {
    const rows = await tx
      .select({
        ...getTableColumns(rfiEntries),
        filesRecordId: rfiAnswers.id,
        organisationName: organisations.legalNameEn,
      })
      .from(rfiEntries)
      .innerJoin(organisations, eq(organisations.id, rfiEntries.orgId))
      .leftJoin(rfiAnswers, eq(rfiAnswers.id, rfiEntries.id))
      .where(eq(rfiEntries.rfiId, rfiId))
      .orderBy(asc(rfiEntries.createdAt), asc(rfiEntries.id));
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as RfiEntryKind,
      body: row.body,
      lang: row.lang as 'en' | 'ar',
      orgId: row.orgId,
      organisationName: row.organisationName,
      costImpact: row.costImpact,
      timeImpact: row.timeImpact,
      createdAt: row.createdAt,
      filesRecordId: row.filesRecordId,
    }));
  }

  /** The other companies now taking part, by name: who signs in, and who is on record only. */
  async otherParties(tx: TenantTransaction, projectId: string, ownOrgId: string) {
    return tx
      .selectDistinct({
        organisationId: participants.organisationId,
        name: organisations.legalNameEn,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          ne(participants.organisationId, ownOrgId),
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      )
      .orderBy(organisations.legalNameEn, participants.organisationId);
  }

  /** A company on the project that works through the platform. */
  async isWorkingParty(tx: TenantTransaction, projectId: string, orgId: string) {
    const rows = await tx
      .select({ accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      );
    return {
      onProject: rows.length > 0,
      signsIn: rows.some((row) => row.accessMode === 'user'),
    };
  }

  /** The subcontractors this company appointed, by the contract register. */
  async appointedSubcontractors(
    tx: TenantTransaction,
    projectId: string,
    employerOrgId: string,
  ): Promise<ReadonlySet<string>> {
    const employed = alias(contractParty, 'employed');
    const employing = alias(contractParty, 'employing');
    const appointee = alias(participants, 'appointee');
    const employer = alias(participants, 'employer');
    const rows = await tx
      .selectDistinct({ organisationId: appointee.organisationId })
      .from(employed)
      .innerJoin(
        employing,
        and(eq(employing.contractId, employed.contractId), eq(employing.role, 'employer')),
      )
      .innerJoin(appointee, eq(appointee.id, employed.participantId))
      .innerJoin(employer, eq(employer.id, employing.participantId))
      .where(
        and(
          eq(employed.role, 'contractor'),
          eq(appointee.projectId, projectId),
          eq(appointee.status, 'active'),
          inArray(appointee.partyType, ['nominated_subcontractor', 'domestic_subcontractor']),
          sql`${appointee.deletedAt} is null`,
          eq(employer.organisationId, employerOrgId),
        ),
      );
    return new Set(rows.map((row) => row.organisationId));
  }

  /** The files of an answer that have not been taken off. */
  async answerFiles(tx: TenantTransaction, holderId: string) {
    return tx
      .select({
        id: grtAttachments.id,
        filename: grtAttachments.originalFilename,
        status: grtAttachments.status,
      })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.recordType, RFI_ANSWER_RECORD_TYPE),
          eq(grtAttachments.recordId, holderId),
          ne(grtAttachments.status, 'deleted'),
        ),
      )
      .orderBy(grtAttachments.createdAt, grtAttachments.id);
  }

  async locationPath(
    tx: TenantTransaction,
    projectId: string,
    nodeId: string,
  ): Promise<string | null> {
    const [node] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.id, nodeId)));
    return node?.path ?? null;
  }
}
