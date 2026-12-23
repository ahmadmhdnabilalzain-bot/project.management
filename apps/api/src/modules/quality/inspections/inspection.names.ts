/** The names a screen shows in place of ids: the place, the work package and the companies. */
import type { InspectionNode } from '@pm/contracts';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { locationNodes, organisations, wbsNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

type Tree = typeof locationNodes | typeof wbsNodes;

const columns = (table: Tree) => ({
  id: table.id,
  parentId: table.parentId,
  nodeType: table.nodeType,
  code: table.code,
  nameEn: table.nameEn,
  nameAr: table.nameAr,
  path: table.path,
  deletedAt: table.deletedAt,
});

/** Every node of one tree of a project, in tree order, each with its ancestors. */
async function tree(tx: TenantTransaction, table: Tree, projectId: string) {
  const rows = await tx
    .select(columns(table))
    .from(table)
    .where(eq(table.projectId, projectId))
    // A space sorts before every character of a code, so a parent is followed by its children.
    .orderBy(asc(sql`replace(${table.path}, '/', ' ') collate "C"`));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows.map(({ parentId, nodeType, path, deletedAt, ...node }) => {
    const parents: InspectionNode['parents'] = [];
    let above = parentId === null ? undefined : byId.get(parentId);
    // The project's own root node is not a part anybody names.
    while (above && above.nodeType !== 'project') {
      parents.unshift({ code: above.code, nameEn: above.nameEn, nameAr: above.nameAr });
      above = above.parentId === null ? undefined : byId.get(above.parentId);
    }
    const isNamable = deletedAt === null && nodeType !== 'project';
    return { node: { ...node, parents }, path, isNamable };
  });
}

export async function projectNodes(tx: TenantTransaction, projectId: string) {
  const locations = await tree(tx, locationNodes, projectId);
  const workPackages = await tree(tx, wbsNodes, projectId);
  return { locations, workPackages };
}

const missing = (id: string): InspectionNode => ({
  id,
  code: '',
  nameEn: '',
  nameAr: null,
  parents: [],
});

export function lookup(nodes: readonly { readonly node: InspectionNode }[]) {
  const byId = new Map(nodes.map(({ node }) => [node.id, node]));
  return (id: string): InspectionNode => byId.get(id) ?? missing(id);
}

export interface CompanyName {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export async function companyNames(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<(id: string) => CompanyName> {
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: organisations.id,
            nameEn: organisations.legalNameEn,
            nameAr: organisations.legalNameAr,
          })
          .from(organisations)
          .where(inArray(organisations.id, [...new Set(ids)]));
  const byId = new Map(rows.map(({ id, ...name }) => [id, name]));
  return (id) => byId.get(id) ?? { nameEn: '', nameAr: null };
}
