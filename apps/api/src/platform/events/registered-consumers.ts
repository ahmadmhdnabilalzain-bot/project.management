import type { ModuleSwitches } from '@pm/contracts';
import { sendConsumers } from '../../modules/document-control/sends/send-consumers.js';
import {
  type DeferredMail,
  deferredMail,
} from '../../modules/document-control/sends/send.consumer.js';
import { drawingRegisterConsumers } from '../../modules/document-control/register/register-consumers.js';
import { submittalConsumers } from '../../modules/document-control/submittals/submittal-consumers.js';
import { paymentClaimConsumers } from '../../modules/payment-claims/register-consumers.js';
import { notificationConsumers } from '../../modules/notification-sources.js';
import type { DeferredDocumentJobs } from '../documents/jobs/deferred-document-jobs.js';
import { documentConsumers } from '../documents/jobs/document-consumers.js';
import type { DeferredDatabase } from '../database/deferred-database.js';
import type { ConsumerDefinition } from './consumers/define-consumer.js';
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
): readonly ConsumerDefinition[] {
  return [
    ...notificationConsumers(logger, switches, database),
    ...documentConsumers(switches, documents),
    ...sendConsumers(switches, documents, mail, database, logger),
    ...drawingRegisterConsumers(logger, switches, database),
    ...submittalConsumers(logger, switches, database),
    ...paymentClaimConsumers(switches, database),
  ];
}
