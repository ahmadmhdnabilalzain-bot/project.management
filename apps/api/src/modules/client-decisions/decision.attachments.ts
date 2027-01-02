import { and, eq, exists, gte, inArray, or, sql } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import {
  clientDecisionFiles,
  clientDecisions,
  clientDecisionUpdates,
  grtAttachments,
  locationNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../attachments/attachable-record-registry.js';
import { DECISION_RECORD_TYPE, SENDING_UPDATE_KINDS } from './decision.schema.js';
import { onSentPlace, sentPlace } from './decision.sent-place.js';
import { asSentTo, UNSENT_CHANGE_STATES } from './decision.sent-version.js';

/** The decision a file hangs on, as far as row security lets the bound company see it. */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: clientDecisions.ownerOrgId,
      status: clientDecisions.status,
      disciplineCode: clientDecisions.disciplineCode,
      locationPath: locationNodes.path,
      sentLocationPath: sentPlace.path,
      createdBy: clientDecisions.createdBy,
      sentContent: clientDecisions.sentContent,
    })
    .from(clientDecisions)
    .leftJoin(locationNodes, eq(locationNodes.id, clientDecisions.locationNodeId))
    .leftJoin(sentPlace, onSentPlace)
    .where(and(eq(clientDecisions.projectId, projectId), eq(clientDecisions.id, id)));
  const [row] = lock ? await query.for('update', { of: clientDecisions }) : await query;
  return row;
}

/**
 * A role taken away after the decision came back does not take the file from those who read the
 * version that was sent.
 */
const inSentVersion = (fileId: string) =>
  and(
    inArray(clientDecisions.status, [...UNSENT_CHANGE_STATES]),
    sql`${clientDecisions.sentContent}->'files' @> ${JSON.stringify([{ attachmentId: fileId }])}::jsonb`,
  );

/**
 * The company that asks reads every file of its decision. Another company reads the ones that went
 * out with it: given a role, which declares that they hold no price, before the last send.
 */
async function hasGoneTo(tx: TenantTransaction, orgId: string, fileId: string) {
  const sentSince = tx
    .select({ at: clientDecisionUpdates.at })
    .from(clientDecisionUpdates)
    .where(
      and(
        eq(clientDecisionUpdates.decisionId, clientDecisions.id),
        inArray(clientDecisionUpdates.kind, [...SENDING_UPDATE_KINDS]),
        gte(clientDecisionUpdates.at, clientDecisionFiles.createdAt),
      ),
    );
  const placed = tx
    .select({ id: clientDecisionFiles.id })
    .from(clientDecisionFiles)
    .where(and(eq(clientDecisionFiles.attachmentId, grtAttachments.id), exists(sentSince)));
  const [row] = await tx
    .select({ id: grtAttachments.id })
    .from(grtAttachments)
    .innerJoin(clientDecisions, eq(clientDecisions.id, grtAttachments.recordId))
    .where(
      and(
        eq(grtAttachments.id, fileId),
        or(eq(clientDecisions.ownerOrgId, orgId), exists(placed), inSentVersion(fileId)),
      ),
    );
  return row !== undefined;
}

/**
 * Files on a decision: pictures, data sheets and what supports the question. The company that asks
 * adds them while the decision is a draft or returned to it; what each one is, is said afterwards.
 */
export function decisionFiles(database: Database): AttachableRecordType {
  return {
    recordType: DECISION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'client_decision:view',
    parentWritePermission: 'client_decision:edit',
    resolve: async ({ tenantId, projectId, partyOrgId }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const held = await fileParent(tx, projectId, id, { lock: false });
        if (held === undefined) return undefined;
        const row = asSentTo(held, partyOrgId);
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          // The company sees the row only because it holds a grant on it. Adding is still the
          // owner's alone: `admitFile` names the owner.
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          ...(row.disciplineCode === null ? {} : { discipline: row.disciplineCode }),
          ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
        };
      });
    },
    mayReadFile: async ({ tenantId, projectId, partyOrgId }: RecordScope, fileId) => {
      if (partyOrgId === undefined) return false;
      return database.withScope({ tenantId, projectId, partyOrgId }, (tx) =>
        hasGoneTo(tx, partyOrgId, fileId),
      );
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await fileParent(tx, projectId, recordId, { lock: true });
      return row === undefined
        ? undefined
        : {
            ownerOrgId: row.ownerOrgId,
            open: row.status === 'draft' || row.status === 'returned',
          };
    },
  };
}
