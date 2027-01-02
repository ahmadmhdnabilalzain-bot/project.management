import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { DeferredDocumentJobs } from '../../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { systemClock } from '../../platform/events/clock.js';
import { ParticipationRepository } from '../auth-session/index.js';
import type { ExportDatasets } from './export-dataset.js';
import { exportConsumer } from './export.consumer.js';

export function exportConsumers(
  switches: ModuleSwitches,
  database: DeferredDatabase,
  documents: DeferredDocumentJobs,
  datasets: ExportDatasets,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('exports')) return [];
  return [
    exportConsumer({
      database,
      participations: new ParticipationRepository(),
      datasets,
      renderer: documents.renderer,
      storage: documents.storage,
      audit: new AuditWriter(),
      clock: systemClock,
    }),
  ];
}
