import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { wbsNodes } from '../../../platform/database/schema/index.js';

/**
 * The work packages a submittal of a project may name: every node of its breakdown that is not
 * archived. What the server accepts on a submittal and what it offers to choose both read this.
 */
export const namableWorkPackages = (projectId: string): SQL | undefined =>
  and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.deletedAt));

/** A search text as `ILIKE` should see it: its own `%`, `_` and `\` are not wildcards. */
export const literally = (text: string) => `%${text.replaceAll(/[\\%_]/g, '\\$&')}%`;
