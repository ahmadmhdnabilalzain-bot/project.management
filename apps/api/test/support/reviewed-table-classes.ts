import { TABLE_CLASSES, type TableClass } from '../../src/platform/database/table-classes.js';

/** The reviewed table-class registry in "schema.table" form, shared by the RLS fitness checks. */
export const REVIEWED_TABLE_CLASSES: Readonly<Record<string, TableClass>> = Object.fromEntries(
  Object.entries(TABLE_CLASSES).map(([table, tableClass]) => [`public.${table}`, tableClass]),
);

/** Classes whose rows are project-scoped: they carry `project_id` and the `tenant_project_scope` policy. */
export const PROJECT_SCOPED_CLASSES: ReadonlySet<string> = new Set(['WSH', 'GRT', 'PRV', 'CON']);
