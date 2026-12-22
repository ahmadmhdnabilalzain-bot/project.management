import type { Database } from '../../platform/database/database.js';
import type { ProgressRepository } from './progress.repository.js';
import type { ScopeLoader } from './progress.resource.js';

/** Reads the attributes the policy decides on, inside the project's own scope. */
export function progressScopeLoader(
  database: Pick<Database, 'withScope'>,
  repository: ProgressRepository,
): ScopeLoader {
  return (principal, projectId, target) =>
    database.withScope({ tenantId: principal.tenantId, projectId }, async (tx) => {
      const access = await repository.participation(tx, projectId, principal.orgId);
      if (access === 'none') return { participates: false, leaf: null };
      const wbsNodeId =
        'wbsNodeId' in target
          ? target.wbsNodeId
          : (await repository.findEntry(tx, projectId, target.entryId))?.wbsNodeId;
      const node =
        wbsNodeId === undefined ? null : await repository.findNode(tx, projectId, wbsNodeId);
      if (node === null) return { participates: true, leaf: null };
      const responsibleOrgId = node.config?.responsibleOrgId ?? null;
      return {
        participates: true,
        leaf: {
          id: node.id,
          responsibleOrgId,
          discipline: node.config?.discipline ?? null,
          locationPath: node.locationPath,
          actsForRecordOnly:
            responsibleOrgId !== null &&
            (await repository.actsForRecordOnly(tx, projectId, principal.orgId, responsibleOrgId)),
        },
      };
    });
}
