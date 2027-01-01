import { randomUUID } from 'node:crypto';

type Query = (text: string, values: unknown[]) => Promise<unknown>;

/**
 * A work package of a project, for a submittal to name. It hangs under the project's one root,
 * which is made first if the project has none.
 */
export async function seedWorkPackage(
  query: Query,
  owner: { readonly tenantId: string; readonly projectId: string; readonly userId: string },
  names: {
    readonly nameEn?: string;
    readonly nameAr?: string;
    readonly code?: string;
    readonly nodeType?: 'package' | 'activity';
  } = {},
): Promise<string> {
  const id = randomUUID();
  const code = names.code ?? id.slice(0, 8).toUpperCase();
  await query(
    `insert into wbs_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth,
       sort_order, created_by, updated_by)
     select $1, $2, $3, 'project', 'ROOT', 'Project', '/ROOT', 0, 0, $4, $4
      where not exists (select 1 from wbs_nodes where project_id = $3 and parent_id is null)`,
    [randomUUID(), owner.tenantId, owner.projectId, owner.userId],
  );
  await query(
    `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en,
       name_ar, path, depth, sort_order, created_by, updated_by)
     select $1, $2, $3, id, $8, $5, $6, $7, path || '/' || $5, 1, 0, $4, $4
       from wbs_nodes where project_id = $3 and parent_id is null`,
    [
      id,
      owner.tenantId,
      owner.projectId,
      owner.userId,
      code,
      names.nameEn ?? 'Ceilings',
      names.nameAr ?? null,
      names.nodeType ?? 'package',
    ],
  );
  return id;
}
