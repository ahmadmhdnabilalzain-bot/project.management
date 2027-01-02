import type { ModuleSwitches } from '@pm/contracts';
import { sendConsumers } from '../../modules/document-control/sends/send-consumers.js';
import {
  type DeferredMail,
  deferredMail,
} from '../../modules/document-control/sends/send.consumer.js';
import { drawingRegisterConsumers } from '../../modules/document-control/register/register-consumers.js';
import { pinConsumers } from '../../modules/document-control/pins/pin-consumers.js';
import { decisionConsumers } from '../../modules/client-decisions/decision-consumers.js';
import { submittalConsumers } from '../../modules/document-control/submittals/submittal-consumers.js';
import { formConsumers } from '../../modules/forms/register-consumers.js';
import { exportDatasets } from '../../modules/export-datasets.js';
import { exportConsumers } from '../../modules/exports/register-consumers.js';
import { progressConsumers } from '../../modules/progress/progress.consumers.js';
import { paymentClaimConsumers } from '../../modules/payment-claims/register-consumers.js';
import { notificationConsumers } from '../../modules/notification-sources.js';
import { secondFactorResetConsumers } from '../../modules/tenancy/second-factor/second-factor-reset-consumers.js';
import {
  type DeferredFactorAdmin,
  deferredFactorAdmin,
} from '../../modules/tenancy/second-factor/factor-admin.js';
import type { DeferredDocumentJobs } from '../documents/jobs/deferred-document-jobs.js';
import { documentConsumers } from '../documents/jobs/document-consumers.js';
import { createTextReader } from '../documents/text/index.js';
import { createTurns } from '../process/turns.js';
import { oneAtATime } from '../documents/overlay/one-at-a-time.js';
import { createOverlayCompositor } from '../documents/overlay/sandbox.js';
import type { DeferredDatabase } from '../database/deferred-database.js';
import type { ConsumerDefinition } from './consumers/define-consumer.js';
import { systemClock } from './clock.js';
import type { EventLogger } from './observability/ports.js';

/**
 * Every consumer of the application. The relay and the worker both build from this list, so they
 * cannot disagree about who receives an event. A module adds its consumers here. An event that
 * no consumer subscribes to is marked published with no receiver (ADR-0013 D2).
 */
export function registeredConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
  documents: DeferredDocumentJobs,
  mail: DeferredMail = deferredMail(),
  factors: DeferredFactorAdmin = deferredFactorAdmin(),
): readonly ConsumerDefinition[] {
  // One for every job that opens a file: each run may take 768 MiB, and the worker has room for one.
  const turns = createTurns();
  const compositor = oneAtATime(createOverlayCompositor(), turns);
  const reader = createTextReader({ turns });
  return [
    ...notificationConsumers(logger, switches, database),
    ...exportConsumers(
      switches,
      database,
      documents,
      exportDatasets({ database, logger, policy: {}, clock: systemClock }),
    ),
    ...documentConsumers(switches, documents, compositor, reader, turns),
    ...sendConsumers(switches, documents, mail, database, logger),
    ...drawingRegisterConsumers(logger, switches, database),
    ...pinConsumers(logger, switches, documents, compositor),
    ...submittalConsumers(logger, switches, database),
    ...paymentClaimConsumers(switches, database),
    ...decisionConsumers(logger, switches, database),
    ...formConsumers(logger, switches, database),
    ...progressConsumers(switches),
    ...secondFactorResetConsumers(switches, factors, database),
  ];
}
