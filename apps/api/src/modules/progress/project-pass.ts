/** One pass over every project of the installation for a recurring job, resumable after a stop. */
import { asc } from 'drizzle-orm';
import { projects } from '../../platform/database/schema/index.js';
import type { Database } from '../../platform/database/database.js';
import type { JobContext } from '../../platform/jobs/define-job.js';

/**
 * Visits each project once, by id. A stop keeps the place, and the next run goes on from there:
 * between two projects, or inside one when `visit` answers with the position it reached (`''` for
 * none yet), which it is then given again. Returns how many projects were finished.
 */
export async function forEachProject(
  database: Database,
  tenantId: string,
  { signal, state }: JobContext,
  visit: (projectId: string, from: string | undefined) => Promise<string | undefined>,
): Promise<number> {
  const all = await database.withTenant(tenantId, (tx) =>
    tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
  );
  // `<last finished>` or `<last finished>|<unfinished>|<position in it>`.
  const [after = '', unfinished, position] = (await state.read())?.split('|') ?? [];
  let reached = after;
  let visited = 0;
  for (const { id } of all) {
    if (id <= after) continue;
    if (signal.aborted) {
      // With nothing visited, what is stored still says where to go on.
      if (visited > 0) await state.write(reached);
      return visited;
    }
    const stoppedAt = await visit(id, id === unfinished ? position : undefined);
    if (typeof stoppedAt === 'string') {
      await state.write([reached, id, stoppedAt].join('|'));
      return visited;
    }
    visited += 1;
    reached = id;
  }
  await state.write(undefined);
  return visited;
}
