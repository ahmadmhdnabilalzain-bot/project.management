import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { CalendarService } from '../../platform/calendar/index.js';
import type { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import type { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import type { WidgetProvider } from '../dashboards/widget-provider.js';
import { AlertReadService } from './alerts/alert-read.service.js';
import { AlertRepository } from './alerts/alert.repository.js';
import { evaluatorOf } from './alerts/evaluator.js';
import { MilestoneRepository } from './milestones/milestone.repository.js';
import { MilestoneService } from './milestones/milestone.service.js';
import { planPartiesLoader } from './plan.resource.js';
import { ProgressReadRepository } from './progress-read.repository.js';
import { ProgressReadService } from './progress-read.service.js';
import { progressLeavesLoader } from './progress.scope-loader.js';
import { progressWidgets } from './progress-widgets.js';
import { ProgressRepository } from './progress.repository.js';

export interface ProgressWidgetPlatform {
  readonly database: Database;
  readonly cursors: CursorSigner;
  readonly calendars: CalendarService;
  readonly audit: AuditWriter;
}

/**
 * The read services behind W36 and W37, built from platform services only: importing the progress
 * module here would mount its routes also on an installation that has it switched off.
 */
export function progressWidgetSources(
  { database, cursors, calendars, audit }: ProgressWidgetPlatform,
  clock: Clock = systemClock,
): readonly WidgetProvider[] {
  const repository = new ProgressRepository();
  const reads = new ProgressReadRepository();
  const milestones = new MilestoneRepository();
  return progressWidgets({
    database,
    overview: new ProgressReadService({ database, repository: reads, clock, cursors }),
    milestones: new MilestoneService({
      milestones,
      evaluator: evaluatorOf(new Outbox({ clock }), () => clock.now()),
      calendars,
      audit,
      clock,
    }),
    alerts: new AlertReadService({
      database,
      reads,
      alerts: new AlertRepository(),
      milestones,
      mainContractors: (tx, projectId) => repository.mainContractors(tx, projectId),
    }),
    leaves: progressLeavesLoader(database, repository, reads),
    parties: planPartiesLoader(database, repository),
  });
}
