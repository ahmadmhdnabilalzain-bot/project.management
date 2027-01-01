import type { CorrespondenceKind, CorrespondenceState } from '@pm/contracts';
import { INSTRUCTION_KINDS } from '@pm/contracts';
import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  correspondence,
  grtAttachments,
  locationNodes,
  organisations,
  participants,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type {
  Correspondence,
  CorrespondenceAttributes,
  LinkedCorrespondence,
  NamedCompany,
} from './correspondence.model.js';
import { CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';

export interface CorrespondenceCriteria {
  readonly kinds?: readonly CorrespondenceKind[] | undefined;
  readonly states?: readonly CorrespondenceState[] | undefined;
  /** Receipt or answer is past this day. */
  readonly lateOn?: string | undefined;
  /** What waits for this company. */
  readonly waitingOn?: string | undefined;
  readonly effect?: 'cost' | 'time' | undefined;
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
}

export interface LinkedRow {
  readonly entry: LinkedCorrespondence;
  readonly attributes: CorrespondenceAttributes;
}

export type CorrespondenceListRow = Correspondence & { readonly cursorAt: string };

const owner = alias(organisations, 'correspondence_owner');
const addressed = alias(organisations, 'correspondence_addressed');

const selection = {
  row: correspondence,
  locationPath: locationNodes.path,
  ownerOrgName: owner.legalNameEn,
  addressedOrgName: addressed.legalNameEn,
  acknowledgedByName: users.displayName,
  cursorAt: exactInstant(correspondence.createdAt),
};

interface Selected {
  readonly row: typeof correspondence.$inferSelect;
  readonly locationPath: string | null;
  readonly ownerOrgName: string;
  readonly addressedOrgName: string;
  readonly acknowledgedByName: string | null;
  readonly cursorAt: string;
}

function lateOn(day: string): SQL | undefined {
  return or(
    and(eq(correspondence.state, 'sent'), lt(correspondence.acknowledgeBy, day)),
    and(inArray(correspondence.state, ['sent', 'acknowledged']), lt(correspondence.replyBy, day)),
  );
}

/** What asks something of this company: confirm, answer, say the effect, or close. */
export function waitingFor(orgId: string): SQL | undefined {
  const toUs = eq(correspondence.addressedOrgId, orgId);
  return or(
    and(toUs, eq(correspondence.state, 'sent')),
    and(
      toUs,
      eq(correspondence.state, 'acknowledged'),
      or(
        sql`${correspondence.replyBy} is not null`,
        and(
          inArray(correspondence.kind, [...INSTRUCTION_KINDS]),
          isNull(correspondence.costEffect),
        ),
      ),
    ),
    and(eq(correspondence.ownerOrgId, orgId), eq(correspondence.state, 'replied')),
  );
}

/** Reads and writes of the table. Row security decides what each company gets back. */
export class CorrespondenceRepository {
  private rows(tx: TenantTransaction) {
    return tx
      .select(selection)
      .from(correspondence)
      .innerJoin(owner, eq(owner.id, correspondence.ownerOrgId))
      .innerJoin(addressed, eq(addressed.id, correspondence.addressedOrgId))
      .leftJoin(users, eq(users.id, correspondence.acknowledgedBy))
      .leftJoin(locationNodes, eq(locationNodes.id, correspondence.locationNodeId));
  }

  /** Puts the names of the copied companies on the rows, with one read for all of them. */
  private async withCopies(
    tx: TenantTransaction,
    found: readonly Selected[],
  ): Promise<CorrespondenceListRow[]> {
    const ids = [...new Set(found.flatMap(({ row }) => row.copyOrgIds))];
    const names = new Map(
      (await this.companies(tx, ids)).map((company) => [company.organisationId, company]),
    );
    return found.map(({ row, ...joined }) => ({
      ...(row as Correspondence),
      ...joined,
      copyTo: row.copyOrgIds.flatMap((id) => names.get(id) ?? []),
    }));
  }

  private async companies(tx: TenantTransaction, ids: readonly string[]): Promise<NamedCompany[]> {
    if (ids.length === 0) return [];
    return tx
      .select({ organisationId: organisations.id, name: organisations.legalNameEn })
      .from(organisations)
      .where(inArray(organisations.id, [...ids]));
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Correspondence | null> {
    const found = await this.rows(tx).where(
      and(eq(correspondence.projectId, projectId), eq(correspondence.id, id)),
    );
    const [record] = await this.withCopies(tx, found);
    return record ?? null;
  }

  /** The first lock of every command, so that two of them never pass each other. */
  async lock(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .select({ id: correspondence.id })
      .from(correspondence)
      .where(eq(correspondence.id, id))
      .for('update');
  }

  /** Newest first. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    criteria: CorrespondenceCriteria,
  ): Promise<readonly CorrespondenceListRow[]> {
    const { kinds, states, waitingOn, effect, after, limit } = criteria;
    const older =
      after === undefined
        ? undefined
        : or(
            sql`${correspondence.createdAt} < ${after.at}::timestamptz`,
            and(
              sql`${correspondence.createdAt} = ${after.at}::timestamptz`,
              lt(correspondence.id, after.id),
            ),
          );
    const found = await this.rows(tx)
      .where(
        and(
          eq(correspondence.projectId, projectId),
          kinds && inArray(correspondence.kind, [...kinds]),
          states && inArray(correspondence.state, [...states]),
          criteria.lateOn === undefined ? undefined : lateOn(criteria.lateOn),
          waitingOn === undefined ? undefined : waitingFor(waitingOn),
          effect === 'cost' ? eq(correspondence.costEffect, true) : undefined,
          effect === 'time' ? eq(correspondence.timeEffect, true) : undefined,
          older,
        ),
      )
      .orderBy(desc(correspondence.createdAt), desc(correspondence.id))
      .limit(limit);
    return this.withCopies(tx, found);
  }

  /** The records one record is linked to, with what the view rule needs of each. */
  private async linked(tx: TenantTransaction, where: SQL): Promise<LinkedRow[]> {
    const rows = await tx
      .select({
        entry: {
          id: correspondence.id,
          kind: correspondence.kind,
          reference: correspondence.ref,
          subject: correspondence.subject,
          state: correspondence.state,
          fromOrganisationName: organisations.legalNameEn,
        },
        attributes: {
          id: correspondence.id,
          ownerOrgId: correspondence.ownerOrgId,
          addressedOrgId: correspondence.addressedOrgId,
          createdBy: correspondence.createdBy,
          disciplineCode: correspondence.disciplineCode,
          locationPath: locationNodes.path,
        },
      })
      .from(correspondence)
      .innerJoin(organisations, eq(organisations.id, correspondence.ownerOrgId))
      .leftJoin(locationNodes, eq(locationNodes.id, correspondence.locationNodeId))
      .where(where)
      .orderBy(asc(correspondence.createdAt), asc(correspondence.id));
    return rows as LinkedRow[];
  }

  async linkedById(tx: TenantTransaction, id: string): Promise<LinkedRow | null> {
    const [row] = await this.linked(tx, eq(correspondence.id, id));
    return row ?? null;
  }

  /** What answers a record, oldest first; another company's unsent draft is not held, so not read. */
  repliesTo(tx: TenantTransaction, id: string): Promise<LinkedRow[]> {
    return this.linked(tx, eq(correspondence.repliesToId, id));
  }

  /** The files of a record that have not been taken off. */
  async files(tx: TenantTransaction, id: string) {
    return tx
      .select({
        id: grtAttachments.id,
        filename: grtAttachments.originalFilename,
        status: grtAttachments.status,
      })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.recordType, CORRESPONDENCE_RECORD_TYPE),
          eq(grtAttachments.recordId, id),
          ne(grtAttachments.status, 'deleted'),
        ),
      )
      .orderBy(grtAttachments.createdAt, grtAttachments.id);
  }

  /** Every company now taking part that signs in, with each part it plays. */
  async workingCompanies(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlyMap<string, { readonly name: string; readonly partyTypes: string[] }>> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        name: organisations.legalNameEn,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(organisations.legalNameEn, participants.organisationId);
    const companies = new Map<string, { name: string; partyTypes: string[] }>();
    for (const { organisationId, partyType, name } of rows) {
      const held = companies.get(organisationId);
      if (held) held.partyTypes.push(partyType);
      else companies.set(organisationId, { name, partyTypes: [partyType] });
    }
    return companies;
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
