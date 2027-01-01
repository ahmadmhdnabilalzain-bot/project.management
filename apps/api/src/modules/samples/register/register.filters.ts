/** The conditions of the register's list that reach into its areas and versions. */
import type { ApprovedSampleQuery } from '@pm/contracts';
import { eq, ilike, or, sql } from 'drizzle-orm';
import { approvedSamples } from './register.schema.js';

/**
 * `at`: the entries that name the place. `applicable`: those that hold there, which are the ones
 * for the whole project and those naming the place or one above it (design 7.3).
 */
export function atPlace(query: ApprovedSampleQuery, placePath: string) {
  const named = sql`exists (
    select 1 from approved_sample_areas a
      join location_nodes n on n.tenant_id = a.tenant_id and n.id = a.location_node_id
     where a.tenant_id = ${approvedSamples.tenantId} and a.approved_sample_id = ${approvedSamples.id}
       and ${
         query.locationMode === 'at'
           ? sql`a.location_node_id = ${query.locationNodeId}`
           : sql`(n.path = ${placePath} or starts_with(${placePath}, n.path || '/'))`
       })`;
  return query.locationMode === 'at'
    ? named
    : or(eq(approvedSamples.appliesProjectWide, true), named);
}

/** The typed text anywhere in the reference, or in what the current version says of the material. */
export function matches(text: string) {
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  return or(
    ilike(approvedSamples.ref, pattern),
    sql`exists (
      select 1 from approved_sample_versions v
       where v.tenant_id = ${approvedSamples.tenantId} and v.id = ${approvedSamples.currentVersionId}
         and (v.material_name_en ilike ${pattern} or v.material_name_ar ilike ${pattern}
              or v.manufacturer ilike ${pattern} or v.model_ref ilike ${pattern}))`,
  );
}
