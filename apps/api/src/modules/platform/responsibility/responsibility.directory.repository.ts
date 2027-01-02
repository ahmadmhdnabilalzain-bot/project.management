/**
 * The names behind the ids of the matrix. Every read takes the ids that rows the caller may see
 * refer to, and `all`, set only for a caller who may edit: then everything that can be chosen.
 */
import { and, type AnyColumn, asc, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  responsibilityRows,
  trades,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** How many live packages or places an editor is offered. */
export const DIRECTORY_LIMIT = 500;

export interface Referenced {
  readonly participants: readonly string[];
  readonly trades: readonly string[];
  readonly packages: readonly string[];
  readonly locations: readonly string[];
}

export interface NodeName {
  readonly id: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
}

const present = (values: readonly (string | null)[]): string[] => [
  ...new Set(values.filter((value): value is string => value !== null)),
];

/** `or` of the conditions that apply; nothing applying matches nothing. */
const either = (...conditions: readonly (SQL | undefined)[]): SQL =>
  or(...conditions) ?? sql`false`;

/** `/a/b` gives `/a` and `/a/b`: each place and every place it stands in. */
const selfAndAbove = (places: readonly { readonly path: string }[]): string[] => [
  ...new Set(
    places.flatMap(({ path }) => {
      const parts = path.split('/');
      return parts.slice(1).map((_, depth) => parts.slice(0, depth + 2).join('/'));
    }),
  ),
];

export class ResponsibilityDirectoryRepository {
  /** `onlyOrgId`: `null` for those who see every row, else the caller's own company. */
  async referenced(
    tx: TenantTransaction,
    projectId: string,
    onlyOrgId: string | null,
  ): Promise<Referenced> {
    const rows = await tx
      .selectDistinct({
        participant: responsibilityRows.responsibleParticipantId,
        trade: responsibilityRows.tradeId,
        workPackage: responsibilityRows.wbsNodeId,
        location: responsibilityRows.lbsNodeId,
      })
      .from(responsibilityRows)
      .innerJoin(participants, eq(participants.id, responsibilityRows.responsibleParticipantId))
      .where(
        and(
          eq(responsibilityRows.projectId, projectId),
          onlyOrgId === null ? undefined : eq(participants.organisationId, onlyOrgId),
        ),
      );
    return {
      participants: present(rows.map((row) => row.participant)),
      trades: present(rows.map((row) => row.trade)),
      packages: present(rows.map((row) => row.workPackage)),
      locations: present(rows.map((row) => row.location)),
    };
  }

  async companies(tx: TenantTransaction, projectId: string, ids: readonly string[], all: boolean) {
    const active = and(eq(participants.status, 'active'), isNull(participants.deletedAt));
    return tx
      .select({
        participantId: participants.id,
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        isActive: sql<boolean>`${participants.status} = 'active' and ${participants.deletedAt} is null`,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          either(inArray(participants.id, [...ids]), all ? active : undefined),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(participants.id));
  }

  async trades(tx: TenantTransaction, ids: readonly string[], all: boolean) {
    return tx
      .select({
        id: trades.id,
        code: trades.code,
        nameEn: trades.nameEn,
        nameAr: trades.nameAr,
        isActive: sql<boolean>`${trades.status} = 'active'`,
      })
      .from(trades)
      .where(either(inArray(trades.id, [...ids]), all ? eq(trades.status, 'active') : undefined))
      .orderBy(asc(trades.nameEn), asc(trades.id));
  }

  /** The referenced packages, and for an editor the live ones up to the limit and one more. */
  async packages(tx: TenantTransaction, projectId: string, ids: readonly string[], all: boolean) {
    const columns = {
      id: wbsNodes.id,
      code: wbsNodes.code,
      nameEn: wbsNodes.nameEn,
      nameAr: wbsNodes.nameAr,
      isLive: sql<boolean>`${wbsNodes.deletedAt} is null`,
    };
    const inProject = eq(wbsNodes.projectId, projectId);
    const referenced = await tx
      .select(columns)
      .from(wbsNodes)
      .where(and(inProject, inArray(wbsNodes.id, [...ids])));
    const offered = all
      ? await tx
          .select(columns)
          .from(wbsNodes)
          .where(and(inProject, eq(wbsNodes.nodeType, 'package'), isNull(wbsNodes.deletedAt)))
          .orderBy(asc(wbsNodes.path))
          .limit(DIRECTORY_LIMIT + 1)
      : [];
    return { referenced, offered };
  }

  /**
   * As `packages`; the referenced places come with every place they stand in, and so do the places
   * a `search` finds, so that each can be written out in full.
   */
  async locations(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
    all: boolean,
    search?: string,
  ) {
    const columns = {
      id: locationNodes.id,
      parentId: locationNodes.parentId,
      code: locationNodes.code,
      nameEn: locationNodes.nameEn,
      nameAr: locationNodes.nameAr,
      path: locationNodes.path,
      isLive: sql<boolean>`${locationNodes.deletedAt} is null`,
    };
    const inProject = eq(locationNodes.projectId, projectId);
    // `strpos`, not `like`: what is typed is text, never a pattern.
    const holds = (column: AnyColumn) => sql`strpos(lower(${column}), lower(${search ?? ''})) > 0`;
    const matches =
      search === undefined
        ? undefined
        : or(holds(locationNodes.code), holds(locationNodes.nameEn), holds(locationNodes.nameAr));
    const offered = all
      ? await tx
          .select(columns)
          .from(locationNodes)
          .where(and(inProject, isNull(locationNodes.deletedAt), matches))
          .orderBy(asc(locationNodes.path))
          .limit(DIRECTORY_LIMIT + 1)
      : [];

    const named = ids.length
      ? await tx
          .select({ path: locationNodes.path })
          .from(locationNodes)
          .where(and(inProject, inArray(locationNodes.id, [...ids])))
      : [];
    // The paths are worked out here: asking the database for each place whether a named one stands
    // under it grows with the product of both.
    const paths = selfAndAbove([
      ...named,
      ...(search === undefined ? [] : offered.slice(0, DIRECTORY_LIMIT)),
    ]);
    const referenced = paths.length
      ? await tx
          .select(columns)
          .from(locationNodes)
          .where(
            and(inProject, sql`${locationNodes.path} = any(${`{${paths.join(',')}}`}::text[])`),
          )
      : [];
    return { referenced, offered };
  }
}
