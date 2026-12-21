import { APPLICATION_SCHEMA, type CatalogueContext } from './catalogue.js';
import type { IsolationViolation } from './types.js';

/**
 * Referential-integrity checks bypass row-level security (ADR-0005 Amendment 2 section 7), so a
 * foreign key between two tenant-owned tables must pair the child's tenant column with the parent's.
 * A table is tenant-owned when it has `tenant_id`, or a column named for it in `tenantColumns`.
 */
export async function foreignKeyViolations(
  { pool }: CatalogueContext,
  tenantColumns: Readonly<Record<string, string>>,
): Promise<IsolationViolation[]> {
  const { rows } = await pool.query<{ object: string; child: string; parent: string }>(
    `with tenant_column as (
       select c.oid as relid, a.attnum
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
         join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
        where a.attname = coalesce($1::jsonb ->> (n.nspname || '.' || c.relname), 'tenant_id')
     )
     select n.nspname || '.' || c.relname || '.' || k.conname as object,
            child_column.attname as child,
            parent_column.attname as parent
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_namespace n on n.oid = c.relnamespace
       join tenant_column ct on ct.relid = k.conrelid
       join tenant_column pt on pt.relid = k.confrelid
       join pg_attribute child_column
         on child_column.attrelid = ct.relid and child_column.attnum = ct.attnum
       join pg_attribute parent_column
         on parent_column.attrelid = pt.relid and parent_column.attnum = pt.attnum
      where k.contype = 'f' and k.conparentid = 0 and ${APPLICATION_SCHEMA}
        and not exists (
          select 1 from unnest(k.conkey, k.confkey) as pair(child, parent)
           where pair.child = ct.attnum and pair.parent = pt.attnum)
      order by 1`,
    [JSON.stringify(tenantColumns)],
  );
  return rows.map(({ object, child, parent }) => ({
    object,
    rule: 'foreign-key-without-tenant',
    detail: `foreign key between tenant-owned tables does not pair ${child} with ${parent}: make it composite, (${child}, ...) REFERENCES parent (${parent}, ...)`,
  }));
}
