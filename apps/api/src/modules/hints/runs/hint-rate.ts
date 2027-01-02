/** The hourly allowance of runs per person, consumed before anything is spent or written. */
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { HintRateLimitedError } from '../hints.errors.js';
import { aiHintRateWindows } from '../hints.schema.js';

export const RUNS_PER_USER_PER_HOUR = 20;

const hourOf = (now: Date): Date => new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);

/** Gives back places that no run was made with. `now` is the time they were taken at. */
export async function returnRunAllowance(
  database: Pick<Database, 'withTenant'>,
  person: { readonly tenantId: string; readonly userId: string },
  now: Date,
  places = 1,
): Promise<void> {
  await database.withTenant(person.tenantId, (tx) =>
    tx
      .update(aiHintRateWindows)
      .set({ runs: sql`${aiHintRateWindows.runs} - ${places}` })
      .where(
        and(
          eq(aiHintRateWindows.tenantId, person.tenantId),
          eq(aiHintRateWindows.userId, person.userId),
          eq(aiHintRateWindows.windowStart, hourOf(now)),
        ),
      ),
  );
}

/** Takes `runs` places of this hour, all of them or none. Counts across projects. */
export async function takeRunAllowance(
  database: Pick<Database, 'withTenant'>,
  person: { readonly tenantId: string; readonly userId: string },
  runs: number,
  now: Date = new Date(),
): Promise<void> {
  if (runs === 0) return;
  if (runs > RUNS_PER_USER_PER_HOUR) throw new HintRateLimitedError();
  const windowStart = hourOf(now);
  const taken = await database.withTenant(person.tenantId, (tx) =>
    tx
      .insert(aiHintRateWindows)
      .values({ tenantId: person.tenantId, userId: person.userId, windowStart, runs })
      .onConflictDoUpdate({
        target: [
          aiHintRateWindows.tenantId,
          aiHintRateWindows.userId,
          aiHintRateWindows.windowStart,
        ],
        set: { runs: sql`${aiHintRateWindows.runs} + ${runs}` },
        setWhere: sql`${aiHintRateWindows.runs} + ${runs} <= ${RUNS_PER_USER_PER_HOUR}`,
      })
      .returning({ runs: aiHintRateWindows.runs }),
  );
  if (taken.length === 0) throw new HintRateLimitedError();
}
