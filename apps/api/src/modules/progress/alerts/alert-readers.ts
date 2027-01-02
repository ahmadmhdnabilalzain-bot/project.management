/**
 * What each person may see of the alerts of one project. The activities and their attributes are
 * read once for a project; only the company's oversight is read per company, once.
 */
import type { Principal } from '@pm/policy';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { ProgressReadRepository } from '../progress-read.repository.js';
import { visibleLeavesOf } from '../progress.resource.js';
import { ProgressRepository } from '../progress.repository.js';
import { alertVisibility, mayViewMilestones } from './alert-visibility.js';

/** The activities of a project: the nodes below the root that have nothing below them. */
export function leafIdsOf(nodes: readonly { id: string; parentId: string | null }[]): string[] {
  const parents = new Set(nodes.map((node) => node.parentId));
  return nodes.filter((node) => node.parentId !== null && !parents.has(node.id)).map((n) => n.id);
}

export function alertReaders(database: ScopedDatabase) {
  const repository = new ProgressRepository();
  const reads = new ProgressReadRepository();

  return async (tenantId: string, projectId: string) => {
    const where = { tenantId, projectId };
    const { leafIds, attributes, mainContractors } = await database.withScope(
      where,
      async (tx) => ({
        leafIds: leafIdsOf(await reads.nodes(tx, projectId)),
        attributes: [...(await reads.leafAttributes(tx, projectId))],
        mainContractors: await repository.mainContractors(tx, projectId),
      }),
    );
    const companies = new Map<string, { takesPart: boolean; oversees: ReadonlySet<string> }>();
    const companyOf = async (orgId: string) => {
      const known = companies.get(orgId);
      if (known !== undefined) return known;
      const company = await database.withScope(where, async (tx) => ({
        takesPart: (await repository.participation(tx, projectId, orgId)) !== 'none',
        oversees: await repository.recordOnlyOversight(tx, projectId, orgId),
      }));
      companies.set(orgId, company);
      return company;
    };

    return async (principal: Principal) => {
      const { takesPart, oversees } = await companyOf(principal.orgId);
      if (!takesPart) return () => false;
      const leaves = attributes.map(([id, leaf]) => ({
        id,
        ...leaf,
        actsForRecordOnly: oversees.has(leaf.responsibleOrgId ?? ''),
      }));
      const viewer = {
        principal,
        mayViewLeaf: visibleLeavesOf(principal, projectId, leaves),
        mayViewMilestones: mayViewMilestones(principal, projectId, mainContractors),
      };
      return alertVisibility(viewer, leafIds);
    };
  };
}
