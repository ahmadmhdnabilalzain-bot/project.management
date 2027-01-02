/** The rules a command on an observation checks before it writes. */
import { and, eq, isNull } from 'drizzle-orm';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import { forbidden } from '../../platform/authz/authz-errors.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projectMembers } from '../../platform/database/schema/project-members.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { findSharedRecordPhotos } from '../attachments/record-files.js';
import type { AssignObservationRequest } from './observation.contract.js';
import type { ObservationRow } from './observation.reading.js';
import { TrainingError } from './training.errors.js';
import { HIGH_RISK_HOURS, OBSERVATION_RECORD_TYPE } from './vocabulary.js';

/** The company that raised it and the company that acts on it. */
export function requireParty(principal: RequestPrincipal, row: ObservationRow): void {
  if (row.ownerOrgId !== principal.orgId && row.assigneeOrgId !== principal.orgId) {
    throw forbidden();
  }
}

/** A high-risk unsafe condition is due within a day, and assigning it again never gives more. */
export function dueAt(row: ObservationRow, asked: string | null, now: Date): Date | null {
  const wanted = asked === null ? null : new Date(asked);
  if (row.obsType !== 'unsafe_condition' || row.riskRating !== 'high') return wanted;
  const latest = new Date(now.getTime() + HIGH_RISK_HOURS * 3_600_000);
  return [wanted, row.dueAt, latest]
    .filter((date) => date !== null)
    .reduce((earliest, date) => (date < earliest ? date : earliest), latest);
}

/** The company is on the project and working, and a named person sits there for it. */
export async function requireAssignee(
  tx: TenantTransaction,
  projectId: string,
  { assigneeOrgId, assigneeUserId }: AssignObservationRequest,
): Promise<void> {
  const working = and(
    eq(participants.projectId, projectId),
    eq(participants.organisationId, assigneeOrgId),
    eq(participants.status, 'active'),
    isNull(participants.deletedAt),
  );
  const [part] = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(working)
    .limit(1);
  if (part === undefined) throw new TrainingError('ASSIGNEE_UNKNOWN');
  if (assigneeUserId === null) return;
  const [seat] = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        working,
        eq(projectMembers.userId, assigneeUserId),
        isNull(projectMembers.deletedAt),
      ),
    )
    .limit(1);
  if (seat === undefined) throw new TrainingError('ASSIGNEE_UNKNOWN');
}

/** A clean photo of the corrected condition, added by the person reporting, in this round. */
export async function requirePhoto(
  tx: TenantTransaction,
  principal: RequestPrincipal,
  row: ObservationRow,
): Promise<void> {
  const photos = await findSharedRecordPhotos(tx, OBSERVATION_RECORD_TYPE, row.id);
  const since = row.assignedAt ?? row.createdAt;
  const shown = photos.some(
    (photo) =>
      photo.status === 'clean' && photo.uploadedBy === principal.userId && photo.createdAt >= since,
  );
  if (!shown) throw new TrainingError('OBSERVATION_PHOTO_REQUIRED');
}
