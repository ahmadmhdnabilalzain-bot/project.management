/** What the matrix screen is told (M05-4b): names for the rows, and choices for an editor. */
import type { ResponsibilityDirectory } from '@pm/contracts';
import { decide } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  DIRECTORY_LIMIT,
  type NodeName,
  type ResponsibilityDirectoryRepository,
} from './responsibility.directory.repository.js';
import type { ResponsibilityViewer } from './responsibility.model.js';
import { responsibilityContext } from './responsibility.resource.js';
import type { ResponsibilityService } from './responsibility.service.js';

/** The referenced nodes and the offered ones, each once, in the order of their codes. */
function merged<Node extends NodeName & { readonly isLive: boolean }>(
  { referenced, offered }: { readonly referenced: Node[]; readonly offered: Node[] },
  mayChoose: (node: Node) => boolean,
) {
  const byId = new Map(
    [...referenced, ...offered.slice(0, DIRECTORY_LIMIT)].map((node) => [node.id, node]),
  );
  return [...byId.values()]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map(({ isLive: _isLive, ...node }) => ({ ...node, canBeChosen: mayChoose(node as Node) }));
}

export class ResponsibilityDirectoryReader {
  constructor(
    private readonly service: ResponsibilityService,
    private readonly repository: ResponsibilityDirectoryRepository,
  ) {}

  async read(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    placeSearch?: string,
  ): Promise<ResponsibilityDirectory> {
    const { principal, projectId } = viewer;
    const standing = await this.service.standing(tx, viewer);
    const mayEdit =
      standing.mayEdit &&
      decide({
        principal,
        permission: 'responsibility:edit',
        resource: responsibilityContext(principal, projectId),
      }).effect === 'allow';
    const ids = await this.repository.referenced(
      tx,
      projectId,
      standing.oversees ? null : principal.orgId,
    );
    const companies = await this.repository.companies(tx, projectId, ids.participants, mayEdit);
    const tradeNames = await this.repository.trades(tx, ids.trades, mayEdit);
    const packages = await this.repository.packages(tx, projectId, ids.packages, mayEdit);
    const locations = await this.repository.locations(
      tx,
      projectId,
      ids.locations,
      mayEdit,
      placeSearch,
    );
    const placesTruncated = locations.offered.length > DIRECTORY_LIMIT;

    return {
      me: { organisationId: principal.orgId, oversees: standing.oversees, mayEdit },
      companies: companies.map(({ isActive, ...company }) => ({
        ...company,
        canBeNamed: mayEdit && isActive,
      })),
      trades: tradeNames.map(({ isActive, ...trade }) => ({
        ...trade,
        canBeChosen: mayEdit && isActive,
      })),
      packages: merged(
        packages,
        (node) => mayEdit && packages.offered.some((o) => o.id === node.id),
      ),
      locations: merged(
        locations,
        (node) => mayEdit && locations.offered.some((o) => o.id === node.id),
      ).map(({ path: _path, ...location }) => location),
      truncated: packages.offered.length > DIRECTORY_LIMIT || placesTruncated,
      placesTruncated,
    };
  }
}
