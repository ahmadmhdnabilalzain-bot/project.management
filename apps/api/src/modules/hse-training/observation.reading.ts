import { and, eq, inArray, or } from 'drizzle-orm';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Observation, ObservationDetail } from './observation.contract.js';
import { observationReporters, observations } from './observation.schema.js';
import { may, oversees, placePath } from './observation.visibility.js';
import { TrainingError } from './training.errors.js';
import type { ListQuery } from './training.contract.js';
import {
  afterCursor,
  inProject,
  oldestFirst,
  type Page,
  pageOf,
  trainingScope,
} from './training.shared.js';

export type ObservationRow = typeof observations.$inferSelect;

const reach = (principal: RequestPrincipal, overseeing: boolean) =>
  overseeing
    ? undefined
    : or(
        eq(observations.ownerOrgId, principal.orgId),
        eq(observations.assigneeOrgId, principal.orgId),
      );

/** The row, if the caller's company reaches it and their role reads it where it sits. */
export async function findReachable(
  tx: TenantTransaction,
  principal: RequestPrincipal,
  projectId: string,
  observationId: string,
  { lock = false } = {},
): Promise<ObservationRow> {
  const overseeing = await oversees(tx, projectId, principal.orgId);
  const query = tx
    .select()
    .from(observations)
    .where(
      and(
        ...inProject(observations, principal, projectId),
        eq(observations.id, observationId),
        reach(principal, overseeing),
      ),
    );
  const [row] = await (lock ? query.for('update') : query);
  if (row === undefined) throw new TrainingError('OBSERVATION_NOT_FOUND');
  const path = await placePath(tx, projectId, row.locationNodeId);
  if (path === undefined || !may(principal, projectId, 'hse_observation:view', path)) {
    throw new TrainingError('OBSERVATION_NOT_FOUND');
  }
  return row;
}

export class ObservationReading {
  constructor(private readonly database: Pick<Database, 'withScope'>) {}

  async list(
    principal: RequestPrincipal,
    projectId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<Observation>> {
    return this.database.withScope(trainingScope(principal, projectId), async (tx) => {
      const overseeing = await oversees(tx, projectId, principal.orgId);
      const within = and(
        ...inProject(observations, principal, projectId),
        reach(principal, overseeing),
      );
      // The places are decided first, so that a page is never short of rows the role cannot read.
      const places = await tx
        .selectDistinct({ id: locationNodes.id, path: locationNodes.path })
        .from(observations)
        .innerJoin(locationNodes, eq(locationNodes.id, observations.locationNodeId))
        .where(within);
      const readable = places
        .filter((place) => may(principal, projectId, 'hse_observation:view', place.path))
        .map((place) => place.id);
      if (readable.length === 0) return { items: [], nextCursor: null };
      const rows = await tx
        .select()
        .from(observations)
        .where(
          afterCursor(
            observations.id,
            cursor,
            ...inProject(observations, principal, projectId),
            inArray(observations.locationNodeId, readable),
            ...[reach(principal, overseeing)].filter((filter) => filter !== undefined),
          ),
        )
        .orderBy(oldestFirst(observations.id))
        .limit(limit + 1);
      return pageOf(rows.map(observationOf), limit);
    });
  }

  async get(
    principal: RequestPrincipal,
    projectId: string,
    observationId: string,
  ): Promise<ObservationDetail> {
    return this.database.withScope(trainingScope(principal, projectId), async (tx) => {
      const row = await findReachable(tx, principal, projectId, observationId);
      // Row security answers this: only the raiser's company has the row.
      const [reporter] = await tx
        .select({ workerId: observationReporters.workerId })
        .from(observationReporters)
        .where(eq(observationReporters.observationId, row.id));
      return { ...observationOf(row), reportedForWorkerId: reporter?.workerId ?? null };
    });
  }
}

export const observationOf = (row: ObservationRow): Observation => ({
  id: row.id,
  ref: row.ref,
  obsType: row.obsType as Observation['obsType'],
  category: row.category as Observation['category'],
  riskRating: row.riskRating as Observation['riskRating'],
  locationNodeId: row.locationNodeId,
  description: row.description,
  descriptionLanguage: row.descriptionLanguage as Observation['descriptionLanguage'],
  ownerOrgId: row.ownerOrgId,
  raisedByUserId: row.raisedBy,
  assigneeOrgId: row.assigneeOrgId,
  assigneeUserId: row.assigneeUserId,
  actionText: row.actionText,
  dueAt: row.dueAt?.toISOString() ?? null,
  doneByUserId: row.doneBy,
  doneAt: row.doneAt?.toISOString() ?? null,
  sentBackReason: row.sentBackReason,
  status: row.status as Observation['status'],
  closedAt: row.closedAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
});
