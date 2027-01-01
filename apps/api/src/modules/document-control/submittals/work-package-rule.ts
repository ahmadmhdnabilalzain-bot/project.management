import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { wbsNodes } from '../../../platform/database/schema/index.js';

/**
 * The work packages a submittal of a project may name: the nodes of type `package` that are not
 * archived (design 02, C-31). The root is the project and an activity is a step of a package. What the server accepts on a submittal and what it offers to choose both read this.
 */
export const namableNodes = (
  projectId: string,
  nodeType: 'package' | 'activity',
): SQL | undefined =>
  and(
    eq(wbsNodes.projectId, projectId),
    eq(wbsNodes.nodeType, nodeType),
    isNull(wbsNodes.deletedAt),
  );

export const namableWorkPackages = (projectId: string): SQL | undefined =>
  namableNodes(projectId, 'package');

/** A search text as `ILIKE` should see it: its own `%`, `_` and `\` are not wildcards. */
export const literally = (text: string) => `%${text.replaceAll(/[\\%_]/g, '\\$&')}%`;
