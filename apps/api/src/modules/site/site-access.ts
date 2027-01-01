import { and, eq, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProjectNotFoundError, ProjectReadOnlyError } from './site.errors.js';

/** How the caller's organisation takes part in the project (RULINGS section 15). */
export interface Participation {
  /** Active participants write; suspended ones only read. */
  readonly active: boolean;
  readonly mainContractor: boolean;
  /** The client side (developer class): with the main contractor, who settles who must report. */
  readonly clientSide: boolean;
}

/**
 * Refuses an organisation that does not take part: invited, removed, deleted and record-only
 * participations see nothing, and get the answer of a project that does not exist.
 */
export async function assertTakesPart(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<Participation> {
  const rows = await tx
    .select({
      status: participants.status,
      partyType: participants.partyType,
      partyClass: participants.partyClass,
    })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, organisationId),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    );
  const live = rows.filter((row) => row.status === 'active' || row.status === 'suspended');
  if (live.length === 0) {
    throw new ProjectNotFoundError();
  }
  const active = live.filter((row) => row.status === 'active');
  return {
    active: active.length > 0,
    mainContractor: active.some((row) => row.partyType === 'main_contractor'),
    clientSide: active.some((row) => row.partyClass === 'developer'),
  };
}

/** `assertTakesPart`, and the participation must allow writing. */
export async function assertMayWrite(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<Participation> {
  const participation = await assertTakesPart(tx, projectId, organisationId);
  if (!participation.active) {
    throw new ProjectReadOnlyError();
  }
  return participation;
}

/**
 * Whether the organisation may change what holds for the whole project: the client side always,
 * anyone else only while the project has no more than one active main contractor. A person needs
 * the permission to edit as well. Call it inside the transaction of the change, so the count is the
 * one that holds.
 */
export async function maySetProjectWide(
  tx: TenantTransaction,
  projectId: string,
  { active, clientSide }: Participation,
): Promise<boolean> {
  if (!active) return false;
  if (clientSide) return true;
  const mainContractors = await tx
    .select({ organisationId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.partyType, 'main_contractor'),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
      ),
    )
    .limit(2);
  return mainContractors.length < 2;
}
