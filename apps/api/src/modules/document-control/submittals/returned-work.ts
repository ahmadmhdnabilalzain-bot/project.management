/**
 * A submittal sent back is work of the company that sent it (design 02 §3.3): those of its people
 * who may resubmit see it in My Work until a new revision is sent or the record is withdrawn.
 */
import type { Principal } from '@pm/policy';
import { and, desc, eq, gt, inArray, isNull, notInArray } from 'drizzle-orm';
import {
  locationNodes,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import { exactInstant } from '../../../platform/http/cursor/instant-position.js';
import type { WorkSource } from '../../platform/notifications/ports.js';
import { submittalAccess } from './submittal.access.js';
import { sentBackTo } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/**
 * Who would resubmit if the company were not suspended. A suspension takes the right to act and not
 * the right to read (RULINGS §31), and My Work is a reading: what waits stays in sight, as an open
 * review step does. The command itself still answers 403.
 */
function asActive({ suspended: _suspended, ...principal }: Principal): Principal {
  return principal;
}

export const returnedSubmittals: WorkSource = {
  recordType: SUBMITTAL_RECORD_TYPE,

  async waiting(tx, { principal, scope }, { after, dueBy, limit }) {
    // There is no date for the resubmission yet, so none of these is due by any instant, and they
    // all follow every item that has a date.
    if (dueBy !== undefined) return [];
    const projectId = scope.projectId ?? '';
    const sent = tx
      .selectDistinctOn([submittalRevisions.submittalId])
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.projectId, projectId),
          notInArray(submittalRevisions.state, ['draft', 'discarded']),
        ),
      )
      .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
      .as('sent');
    const rows = await tx
      .select({
        id: sent.id,
        recordId: submittals.id,
        state: sent.state,
        createdAt: exactInstant(sent.updatedAt),
        ownerOrgId: submittals.ownerOrgId,
        createdBy: submittals.createdBy,
        disciplineCode: sent.disciplineCode,
        locationPath: locationNodes.path,
      })
      .from(submittals)
      .innerJoin(sent, eq(sent.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, sent.locationNodeId))
      .where(
        and(
          eq(submittals.projectId, projectId),
          isNull(submittals.deletedAt),
          sentBackTo(principal.orgId),
          inArray(sent.state, ['returned', 'rejected']),
          after?.dueAt === null ? gt(sent.id, after.id) : undefined,
        ),
      )
      .orderBy(sent.id)
      .limit(limit);
    const access = submittalAccess(asActive(principal), projectId);
    return rows.map((row) => ({
      id: row.id,
      projectId,
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: row.recordId,
      kind: row.state === 'rejected' ? 'resubmitRejected' : 'resubmitReturned',
      dueAt: null,
      createdAt: row.createdAt,
      actionable: access.maySubmit({ ...row, id: row.recordId }),
    }));
  },
};
