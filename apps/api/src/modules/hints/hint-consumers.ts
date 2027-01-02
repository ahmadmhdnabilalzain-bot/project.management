import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { DeferredDatabase } from '../../platform/database/deferred-database.js';
import type { DeferredDocumentJobs } from '../../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { AiBudgetRepository } from '../assistant/budget/budget.repository.js';
import { AiBudgetService } from '../assistant/budget/budget.service.js';
import type { ClientSector } from '../assistant/gate.js';
import { loadCatalogue } from './catalogue/catalogue.js';
import { inventedCorpus } from './corpus/invented-corpus.js';
import { HINTS } from './hints.feature.js';
import { type HintStops, NO_STOPS } from './monitoring/stops.js';
import { createFakeReviewAdapter } from './review/fake-review.adapter.js';
import { hintRunConsumer } from './runs/hint-run.consumer.js';

/** The worker of the hint runs. None while the module is off. */
export function hintConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
  documents: DeferredDocumentJobs,
  sector: ClientSector,
  stops: HintStops = NO_STOPS,
): readonly ConsumerDefinition[] {
  if (!switches.isEnabled('hints')) return [];
  const audit = new AuditWriter();
  return [
    hintRunConsumer({
      sector,
      stops,
      documents,
      audit,
      catalogue: loadCatalogue(),
      corpus: inventedCorpus(),
      model: createFakeReviewAdapter(),
      budget: new AiBudgetService({ database, repository: new AiBudgetRepository(HINTS), audit }),
      grants: new RecordGrantService(audit),
      guard: new MoneyGuard({
        warn: (detail: object, message: string) => {
          logger.warn({ ...detail }, message);
        },
      } as never),
    }),
  ];
}
