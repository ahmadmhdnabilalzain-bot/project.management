/**
 * The nightly check of design 03 section 3.3: a series whose meetings nobody closed or cancelled
 * still gets its next one. It works in the scope of the company that runs the series, so row
 * security decides what it sees and writes, and no login or definer of its own is needed.
 */
import { sql } from 'drizzle-orm';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../../platform/calendar/drizzle-calendar-settings.js';
import type { Database } from '../../../platform/database/database.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { PartyShortCodes } from '../../../platform/numbering/party-short-codes.js';
import { SiteSettingsRepository } from '../site-settings.repository.js';
import { MeetingGenerationRepository, type Runner } from './meeting-generation.repository.js';
import { MeetingGenerator } from './meeting-generator.js';
import { MeetingSeriesService } from './meeting-series.service.js';
import { MeetingRepository } from './meeting.repository.js';

interface Counts {
  companies: number;
  series: number;
  generated: number;
  failed: number;
}

const keyOf = ({ projectId, organisationId }: Runner): string => `${projectId}/${organisationId}`;

/** `undefined` when the installation holds no tenant, or more than one. */
async function tenantOfInstallation(database: Database): Promise<string | undefined> {
  const found = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return found.rows[0]?.id ?? undefined;
}

function seriesService(now: () => Date): MeetingSeriesService {
  const repository = new MeetingRepository();
  const audit = new AuditWriter();
  const generator = new MeetingGenerator(
    repository,
    // The allocator only writes debug detail, which a job's logger does not carry.
    new NumberingService({ debug: () => undefined }),
    new RecordGrantService(audit),
    audit,
    new CalendarService(new DrizzleCalendarSettings()),
    new PartyShortCodes(),
  );
  return new MeetingSeriesService(repository, generator, new SiteSettingsRepository(), audit, now);
}

export function meetingGenerationRun(
  database: Database,
  logger: EventLogger,
  now: () => Date = () => new Date(),
): JobRun {
  const lookups = new MeetingGenerationRepository();
  const series = seriesService(now);

  /** One failure stays with its company or series: the rest of the installation goes on. */
  const attempt = async (
    counts: Counts,
    where: Record<string, string>,
    work: () => Promise<void>,
  ): Promise<void> => {
    try {
      await work();
    } catch (error) {
      counts.failed += 1;
      logger.warn(
        { ...where, code: 'MEETING_GENERATION_FAILED', cause: errorClassName(error) },
        'the next meeting could not be generated; it is tried again at the next run',
      );
    }
  };

  const serve = async (tenantId: string, runner: Runner, counts: Counts): Promise<void> => {
    const { projectId, organisationId } = runner;
    const scope = { tenantId, projectId, partyOrgId: organisationId };
    const due = await database.withScope(scope, (tx) => lookups.seriesRunBy(tx, runner));
    for (const { id: seriesId, createdBy } of due) {
      counts.series += 1;
      await attempt(counts, { projectId, seriesId }, async () => {
        const made = await database.withScope(scope, (tx) =>
          series.generateNext(tx, { systemFor: createdBy }, { seriesId, projectId }),
        );
        if (made) counts.generated += 1;
      });
    }
  };

  return async ({ signal, state }: JobContext) => {
    const counts: Counts = { companies: 0, series: 0, generated: 0, failed: 0 };
    const tenantId = await tenantOfInstallation(database);
    if (tenantId === undefined) {
      logger.warn({ job: 'site.meeting-generation' }, 'no single tenant: nothing generated');
      return { ...counts };
    }
    const runners = await database.withTenant(tenantId, (tx) => lookups.runners(tx));
    const after = await state.read();
    let reached = after;
    for (const runner of runners) {
      if (after !== undefined && keyOf(runner) <= after) continue;
      if (signal.aborted) {
        await state.write(reached);
        return { ...counts };
      }
      counts.companies += 1;
      await attempt(counts, { projectId: runner.projectId }, () => serve(tenantId, runner, counts));
      reached = keyOf(runner);
    }
    await state.write(undefined);
    return { ...counts };
  };
}
