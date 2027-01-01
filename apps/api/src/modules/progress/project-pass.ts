/** One pass over every project of the installation for a recurring job, resumable after a stop. */
import { asc } from 'drizzle-orm';
import { projects } from '../../platform/database/schema/index.js';
import type { Database } from '../../platform/database/database.js';
import type { JobContext } from '../../platform/jobs/define-job.js';

/**
 * Visits each project once, by id. A stop between two projects keeps the place, and the next run
 * goes on from there. Returns how many were visited.
 */
export async function forEachProject(
  database: Database,
  tenantId: string,
  { signal, state }: JobContext,
  visit: (projectId: string) => Promise<void>,
): Promise<number> {
  const all = await database.withTenant(tenantId, (tx) =>
    tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
  );
  const after = await state.read();
  let reached = after;
  let visited = 0;
  for (const { id } of all) {
    if (after !== undefined && id <= after) continue;
    if (signal.aborted) {
      await state.write(reached);
      return visited;
    }
    await visit(id);
    visited += 1;
    reached = id;
  }
  await state.write(undefined);
  return visited;
}
