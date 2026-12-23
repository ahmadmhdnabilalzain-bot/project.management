import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import {
  locationNodes,
  rfiAnswers,
  rfiEntries,
  rfis,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  AttachableRecordType,
  RecordScope,
} from '../../attachments/attachable-record-registry.js';
import { RFI_ANSWER_RECORD_TYPE, RFI_RECORD_TYPE } from './rfi.schema.js';

/** The request a file hangs on, as far as row security lets the bound company see it. */
async function fileParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: rfis.ownerOrgId,
      state: rfis.state,
      disciplineCode: rfis.disciplineCode,
      locationPath: locationNodes.path,
      createdBy: rfis.createdBy,
    })
    .from(rfis)
    .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId))
    .where(and(eq(rfis.projectId, projectId), eq(rfis.id, id)));
  const [row] = lock ? await query.for('update', { of: rfis }) : await query;
  return row;
}

/**
 * Files on a request: the sketches and photographs of the question. The company that asks adds them
 * while it is a draft; once sent they are fixed with it, and the company asked reads them.
 */
export function rfiFiles(database: Database): AttachableRecordType {
  return {
    recordType: RFI_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'rfi:view',
    parentWritePermission: 'rfi:edit',
    resolve: async ({ tenantId, projectId, partyOrgId }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const row = await fileParent(tx, projectId, id, { lock: false });
        if (row === undefined) return undefined;
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          // The company sees the row only because it holds a grant on it. Adding is still the
          // owner's alone: `admitFile` names the owner.
          assignedOrgId: partyOrgId,
          ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
          discipline: row.disciplineCode,
          ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
        };
      });
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await fileParent(tx, projectId, recordId, { lock: true });
      return row === undefined
        ? undefined
        : { ownerOrgId: row.ownerOrgId, open: row.state === 'draft' };
    },
  };
}

/** The holder of an answer's files with what the policy needs of its request. */
async function answerParent(
  tx: TenantTransaction,
  projectId: string,
  id: string,
  { lock }: { lock: boolean },
) {
  const query = tx
    .select({
      ownerOrgId: rfiAnswers.ownerOrgId,
      state: rfis.state,
      sent: rfiEntries.id,
      disciplineCode: rfis.disciplineCode,
      locationPath: locationNodes.path,
      createdBy: rfiAnswers.createdBy,
    })
    .from(rfiAnswers)
    .innerJoin(rfis, eq(rfis.id, rfiAnswers.rfiId))
    .leftJoin(rfiEntries, eq(rfiEntries.id, rfiAnswers.id))
    .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId))
    .where(and(eq(rfiAnswers.projectId, projectId), eq(rfiAnswers.id, id)));
  // The request's row is the lock: sending the answer takes the same one.
  const [row] = lock ? await query.for('update', { of: rfis }) : await query;
  return row;
}

/**
 * Files on an answer: a marked drawing, a sketch. The company asked adds them until it sends the
 * answer; then the company that asked and the readers of the request have them, and they are fixed.
 */
export function rfiAnswerFiles(database: Database): AttachableRecordType {
  return {
    recordType: RFI_ANSWER_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'rfi:view',
    parentWritePermission: 'rfi:respond',
    resolve: async ({ tenantId, projectId, partyOrgId }: RecordScope, id) => {
      if (partyOrgId === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const row = await answerParent(tx, projectId, id, { lock: false });
        if (row === undefined) return undefined;
        return {
          tenantId,
          projectId,
          id,
          ownerOrgId: row.ownerOrgId,
          assignedOrgId: partyOrgId,
          createdBy: row.createdBy,
          discipline: row.disciplineCode,
          ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
        };
      });
    },
    admitFile: async (tx, { projectId, recordId }) => {
      const row = await answerParent(tx, projectId, recordId, { lock: true });
      if (row === undefined) return undefined;
      const awaited = row.state === 'open' || row.state === 'clarification_requested';
      return { ownerOrgId: row.ownerOrgId, open: awaited && row.sent === null };
    },
  };
}
