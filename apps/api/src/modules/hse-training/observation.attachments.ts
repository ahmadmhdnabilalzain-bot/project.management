/**
 * Photos of an observation. A file is as private as its observation: the company is within reach
 * and the person's role reads it where it sits. Whoever raised it may add to it without the
 * permission to edit, which a foreman does not hold.
 */
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import { observations } from './observation.schema.js';
import { oversees, placePath, reading } from './observation.visibility.js';
import { OBSERVATION_RECORD_TYPE } from './vocabulary.js';

const one = (projectId: string, id: string) =>
  and(eq(observations.projectId, projectId), eq(observations.id, id));

export function observationAttachments(
  database: Pick<Database, 'withScope'>,
): AttachableRecordType {
  return {
    recordType: OBSERVATION_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'hse_observation:view',
    parentWritePermission: 'hse_observation:edit',
    author: {
      permission: 'hse_observation:create',
      holds: ({ tenantId, projectId, partyOrgId }, id, userId) =>
        database.withScope({ tenantId, projectId }, async (tx) => {
          const [row] = await tx.select().from(observations).where(one(projectId, id));
          return row?.raisedBy === userId && row.ownerOrgId === partyOrgId;
        }),
    },
    takesFiles: ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const [row] = await tx.select().from(observations).where(one(projectId, id));
        return row !== undefined && row.status !== 'closed';
      }),
    resolve: ({ tenantId, projectId, partyOrgId, principal }, id, purpose) => {
      // Without them nothing can be decided, so the record does not exist for this request.
      if (partyOrgId === undefined || principal === undefined) return undefined;
      return database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const [row] = await tx.select().from(observations).where(one(projectId, id));
        if (row === undefined) return undefined;
        const party = row.ownerOrgId === partyOrgId || row.assigneeOrgId === partyOrgId;
        // Overseeing the project lets a company read; only the two sides add to the record.
        if (!party && (purpose === 'write' || !(await oversees(tx, projectId, partyOrgId)))) {
          return undefined;
        }
        const path = await placePath(tx, projectId, row.locationNodeId);
        if (path === undefined) return undefined;
        const permission = purpose === 'write' ? 'hse_observation:edit' : 'hse_observation:view';
        return reading(principal, projectId, permission, path);
      });
    },
  };
}
