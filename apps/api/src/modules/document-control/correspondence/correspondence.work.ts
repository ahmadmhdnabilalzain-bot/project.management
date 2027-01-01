/**
 * What waits on a message: the recipient confirms receipt, then answers when an answer was asked
 * for; the writer closes it once answered.
 */
import type { WorkKind } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { and, eq, isNotNull, or, sql } from 'drizzle-orm';
import { correspondence, locationNodes } from '../../../platform/database/schema/index.js';
import { exactInstant } from '../../../platform/http/cursor/instant-position.js';
import type { WorkSource } from '../../platform/notifications/ports.js';
import { endOfDubaiDay } from '../submittals/domain/review-due.js';
import { placedWithin } from '../submittals/returned-work.js';
import { correspondenceAccess } from './correspondence.access.js';
import type { CorrespondenceAccess, CorrespondenceAttributes } from './correspondence.model.js';
import { CORRESPONDENCE_RECORD_TYPE } from './correspondence.schema.js';

/** A suspension takes the right to act, not the right to read (RULINGS §31). */
function asActive({ suspended: _suspended, ...principal }: Principal): Principal {
  return principal;
}

type May = (access: CorrespondenceAccess, record: CorrespondenceAttributes) => boolean;

const KIND_OF = {
  sent: ['correspondenceAcknowledge', (access, record) => access.mayAcknowledge(record)],
  acknowledged: ['correspondenceReply', (access, record) => access.mayReply(record)],
  replied: ['correspondenceClose', (access, record) => access.mayEdit(record)],
} as const satisfies Record<string, readonly [WorkKind, May]>;

export const correspondenceWork: WorkSource = {
  recordType: CORRESPONDENCE_RECORD_TYPE,

  async waiting(tx, { principal, scope }, query) {
    const projectId = scope.projectId ?? '';
    const access = correspondenceAccess(asActive(principal), projectId);
    const day = sql<
      string | null
    >`case ${correspondence.state} when 'sent' then ${correspondence.acknowledgeBy} when 'acknowledged' then ${correspondence.replyBy} end`;
    const toUs = eq(correspondence.addressedOrgId, principal.orgId);
    const rows = await tx
      .select({
        id: correspondence.id,
        state: correspondence.state,
        createdAt: exactInstant(correspondence.updatedAt),
        dueOn: day.as('waiting_due_on'),
        ownerOrgId: correspondence.ownerOrgId,
        addressedOrgId: correspondence.addressedOrgId,
        createdBy: correspondence.createdBy,
        disciplineCode: correspondence.disciplineCode,
        locationPath: locationNodes.path,
      })
      .from(correspondence)
      .leftJoin(locationNodes, eq(locationNodes.id, correspondence.locationNodeId))
      .where(
        and(
          eq(correspondence.projectId, projectId),
          or(
            and(toUs, eq(correspondence.state, 'sent')),
            and(toUs, eq(correspondence.state, 'acknowledged'), isNotNull(correspondence.replyBy)),
            and(
              eq(correspondence.state, 'replied'),
              eq(correspondence.ownerOrgId, principal.orgId),
            ),
          ),
          placedWithin(day, correspondence.id, query),
        ),
      )
      .orderBy(sql`${day} asc nulls last`, correspondence.id)
      .limit(query.limit);
    return rows.map((row) => {
      const [kind, may] = KIND_OF[row.state as keyof typeof KIND_OF];
      return {
        id: row.id,
        projectId,
        recordType: CORRESPONDENCE_RECORD_TYPE,
        recordId: row.id,
        kind,
        dueAt:
          row.dueOn === null ? null : endOfDubaiDay(row.dueOn).toISOString().replace('Z', '000Z'),
        createdAt: row.createdAt,
        actionable: may(access, row),
      };
    });
  },
};
